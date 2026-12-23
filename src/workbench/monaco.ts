// The only module that imports Monaco, so the rest of the workbench can be
// tested without it and Home never loads it.
import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import CssWorker from "monaco-editor/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/language/html/html.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";
import TsWorker from "monaco-editor/language/typescript/ts.worker?worker";
import { register } from "../editCommands";
import { diskEdit } from "./autosave";
import { languageFor } from "./languages";

// Vite inlines Monaco's own editor-worker URL as a data: URL, which cannot
// load its imports and is blocked by the CSP, so every worker is bundled
// here as its own file instead.
self.MonacoEnvironment = {
  getWorker(_workerId: string, label: string): Worker {
    switch (label) {
      case "json":
        return new JsonWorker();
      case "css":
      case "scss":
      case "less":
        return new CssWorker();
      case "html":
      case "handlebars":
      case "razor":
        return new HtmlWorker();
      case "typescript":
      case "javascript":
        return new TsWorker();
      default:
        return new EditorWorker();
    }
  },
};

monaco.editor.defineTheme("hobby-dark", {
  base: "vs-dark",
  inherit: true,
  rules: [],
  colors: {
    "editor.background": "#141414",
    "editorGutter.background": "#141414",
    "editor.lineHighlightBackground": "#1f1f1f",
    "editorCursor.foreground": "#ffd23f",
    "editorWidget.background": "#1b1b1b",
  },
});

export interface CodeEditorHandlers {
  onDirtyChange(path: string, dirty: boolean): void;
  /** Any edit to a document, typed or applied from disk. */
  onChange(path: string): void;
  onCursor(line: number, col: number): void;
  onSave(): void;
  /** The editor text lost focus. */
  onBlur(): void;
}

export interface CodeEditor {
  /** Create or reuse the document's model and make it the active one. */
  openDocument(path: string, text: string): void;
  closeDocument(path: string): void;
  activePath(): string | null;
  /** `preserveBOM` keeps a file's byte order mark, for writing it back. */
  getText(path: string, opts?: { preserveBOM?: boolean }): string;
  /** Changes with every edit and returns to an earlier value on undo; -1 without a document. */
  versionId(path: string): number;
  /**
   * Replace the text with the disk's: one undoable edit over the part that
   * differs, so selections outside it stay. Then the document is saved.
   */
  applyDiskText(path: string, text: string): void;
  markSaved(path: string): void;
  /** Mark a document unsaved (a kept edit restored after the workbench reopened). */
  markUnsaved(path: string): void;
  isDirty(path: string): boolean;
  dirtyPaths(): string[];
  layout(): void;
  focus(): void;
  /** Move the cursor of the active document to a line and column and show it. */
  reveal(line: number, col: number): void;
  /** Run an editor action by id, as the Edit menu does (e.g. "editor.action.selectAll"). */
  trigger(id: string): void;
  /** Dispose every model and the editor. */
  dispose(): void;
}

interface Doc {
  model: monaco.editor.ITextModel;
  savedVersion: number;
  dirty: boolean;
  listener: monaco.IDisposable;
}

export function createCodeEditor(parent: HTMLElement, handlers: CodeEditorHandlers): CodeEditor {
  const editor = monaco.editor.create(parent, {
    model: null,
    theme: "hobby-dark",
    automaticLayout: true,
    fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
    fontSize: 13,
    minimap: { enabled: false },
    wordWrap: "on",
    wrappingIndent: "same",
    // The textarea input path, so WebKit's shortcut handling is the long-standing one.
    editContext: false,
    scrollBeyondLastLine: false,
    renderWhitespace: "selection",
  });
  const trigger = (id: string) => editor.trigger("menu", id, null);
  // The Edit menu's Undo, Redo and Select All reach the editor through the
  // router. They act on the model directly, as Monaco's own commands do, so
  // the effect does not depend on Monaco's focus bookkeeping.
  const unregister = register({
    name: "monaco",
    owns: () => editor.hasTextFocus(),
    run: (cmd) => {
      const model = editor.getModel();
      if (!model) return true;
      if (cmd === "selectAll") editor.setSelection(model.getFullModelRange());
      else if (editor.getOption(monaco.editor.EditorOption.readOnly)) return true;
      else if (cmd === "undo") void model.undo();
      else void model.redo();
      return true;
    },
  });
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => handlers.onSave());
  editor.onDidChangeCursorPosition((e) => handlers.onCursor(e.position.lineNumber, e.position.column));
  editor.onDidBlurEditorText(() => handlers.onBlur());

  const docs = new Map<string, Doc>();
  let active: string | null = null;

  const openDocument = (path: string, text: string): void => {
    let doc = docs.get(path);
    if (!doc) {
      const language = languageFor(path);
      const model = monaco.editor.createModel(text, language, monaco.Uri.file(`/${path}`));
      model.updateOptions({ tabSize: language === "python" ? 4 : 2, insertSpaces: true });
      const created: Doc = {
        model,
        savedVersion: model.getAlternativeVersionId(),
        dirty: false,
        listener: model.onDidChangeContent(() => {
          const dirty = model.getAlternativeVersionId() !== created.savedVersion;
          if (dirty !== created.dirty) {
            created.dirty = dirty;
            handlers.onDirtyChange(path, dirty);
          }
          handlers.onChange(path);
        }),
      };
      doc = created;
      docs.set(path, doc);
    }
    active = path;
    editor.setModel(doc.model);
    const pos = editor.getPosition();
    handlers.onCursor(pos?.lineNumber ?? 1, pos?.column ?? 1);
  };

  const closeDocument = (path: string): void => {
    const doc = docs.get(path);
    if (!doc) return;
    if (active === path) {
      editor.setModel(null);
      active = null;
    }
    doc.listener.dispose();
    doc.model.dispose();
    docs.delete(path);
  };

  const markSaved = (path: string): void => {
    const doc = docs.get(path);
    if (!doc) return;
    doc.savedVersion = doc.model.getAlternativeVersionId();
    if (doc.dirty) {
      doc.dirty = false;
      handlers.onDirtyChange(path, false);
    }
  };

  const applyDiskText = (path: string, text: string): void => {
    const doc = docs.get(path);
    if (!doc) return;
    const model = doc.model;
    const mine = model.getValue();
    const { start, end, text: middle } = diskEdit(mine, text);
    if (start < end || middle !== "") {
      const from = model.getPositionAt(start);
      const to = model.getPositionAt(end);
      model.pushStackElement();
      // Cursors are tracked by the model, so ones outside the edit keep their place.
      model.pushEditOperations(
        editor.getModel() === model ? editor.getSelections() : [],
        [{ range: new monaco.Range(from.lineNumber, from.column, to.lineNumber, to.column), text: middle }],
        () => null,
      );
      model.pushStackElement();
    }
    markSaved(path);
  };

  return {
    openDocument,
    closeDocument,
    activePath: () => active,
    getText: (path, opts) => docs.get(path)?.model.getValue(undefined, opts?.preserveBOM ?? false) ?? "",
    versionId: (path) => docs.get(path)?.model.getAlternativeVersionId() ?? -1,
    applyDiskText,
    markSaved,
    markUnsaved: (path) => {
      const doc = docs.get(path);
      if (!doc) return;
      doc.savedVersion = -1;
      if (!doc.dirty) {
        doc.dirty = true;
        handlers.onDirtyChange(path, true);
      }
    },
    isDirty: (path) => docs.get(path)?.dirty ?? false,
    dirtyPaths: () => [...docs].filter(([, d]) => d.dirty).map(([p]) => p),
    layout: () => editor.layout(),
    focus: () => editor.focus(),
    reveal: (line, col) => {
      editor.setPosition({ lineNumber: line, column: col });
      editor.revealLineInCenter(line);
      editor.focus();
    },
    trigger,
    dispose: () => {
      unregister();
      for (const path of [...docs.keys()]) closeDocument(path);
      editor.dispose();
    },
  };
}
