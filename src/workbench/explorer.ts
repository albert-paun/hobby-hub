import { api, type DirItem } from "../api";
import { errorText, h } from "../ui/dom";
import { chevronDown, chevronRight, file, folder as folderIcon, plus } from "../ui/icons";

export interface Explorer {
  el: HTMLElement;
  refresh(): Promise<void>;
  /** Highlight the open file in the tree. */
  setActive(path: string | null): void;
}

/** A new file name relative to the activity folder, or an error message. */
export function checkNewFileName(name: string): string | null {
  if (!name) return "Enter a file name";
  if (name.startsWith("/") || name.split("/").includes("..")) return "Use a name inside this folder";
  return null;
}

/** Side bar view: the activity folder as a lazily loaded tree. */
export function createExplorer(folder: string, folderName: string, onOpen: (path: string) => void): Explorer {
  let activePath: string | null = null;
  const tree = h("div", { class: "explorer-tree", role: "tree", "aria-label": "Files" });
  const message = h("p", { class: "explorer-message", role: "status", hidden: true });

  const markActive = () => {
    for (const b of tree.querySelectorAll<HTMLElement>(".tree-item.file")) {
      b.classList.toggle("active", b.dataset.path === activePath);
    }
  };

  const listing = async (path: string, depth: number): Promise<HTMLElement> => {
    const items = await api.listDir(path);
    return h("ul", { role: "group" }, items.map((item) => treeItem(item, depth)));
  };

  const indent = (depth: number) => `padding-left: ${8 + depth * 12}px`;

  const treeItem = (item: DirItem, depth: number): HTMLElement => {
    if (!item.is_dir) {
      return h(
        "li",
        { role: "none" },
        h(
          "button",
          {
            class: `tree-item file${item.path === activePath ? " active" : ""}`,
            role: "treeitem",
            "data-path": item.path,
            style: indent(depth),
            onclick: () => onOpen(item.path),
          },
          h("span", { class: "tree-chevron" }),
          file(14),
          h("span", { class: "tree-name" }, item.name),
        ),
      );
    }
    const li = h("li", { role: "none" });
    let open = false;
    const chevron = h("span", { class: "tree-chevron" }, chevronRight(14));
    const toggle = h(
      "button",
      {
        class: "tree-item folder",
        role: "treeitem",
        "aria-expanded": "false",
        "data-path": item.path,
        style: indent(depth),
        onclick: async () => {
          open = !open;
          toggle.setAttribute("aria-expanded", String(open));
          chevron.replaceChildren(open ? chevronDown(14) : chevronRight(14));
          li.querySelector("ul")?.remove();
          if (open) {
            li.append(
              await listing(item.path, depth + 1).catch((e) => h("ul", {}, h("li", { class: "explorer-error" }, errorText(e)))),
            );
          }
        },
      },
      chevron,
      folderIcon(14),
      h("span", { class: "tree-name" }, item.name),
    );
    li.append(toggle);
    return li;
  };

  const refresh = async (): Promise<void> => {
    try {
      tree.replaceChildren(await listing(folder, 0));
    } catch (e) {
      tree.replaceChildren(h("p", { class: "explorer-error" }, errorText(e)));
    }
  };

  const input = h("input", { class: "new-file-input", type: "text", "aria-label": "New file name", hidden: true });
  const hideInput = () => {
    input.hidden = true;
    input.value = "";
  };
  input.addEventListener("keydown", async (ev) => {
    if (ev.key === "Escape") {
      hideInput();
      message.hidden = true;
      return;
    }
    if (ev.key !== "Enter") return;
    ev.preventDefault();
    const name = input.value.trim();
    const problem = checkNewFileName(name);
    if (problem) {
      message.textContent = problem;
      message.hidden = false;
      return;
    }
    const path = `${folder}/${name}`;
    try {
      await api.writeFile(path, "", { createNew: true });
      hideInput();
      message.hidden = true;
      await refresh();
      onOpen(path);
    } catch (e) {
      message.textContent = errorText(e);
      message.hidden = false;
    }
  });

  const el = h(
    "section",
    { class: "sb-view explorer", "aria-label": "Explorer" },
    h("h2", { class: "sb-title" }, "Explorer"),
    h(
      "div",
      { class: "explorer-header" },
      h("span", { class: "explorer-folder" }, folderName),
      h(
        "button",
        {
          class: "icon-btn new-file",
          "aria-label": "New file",
          title: "New file",
          onclick: () => {
            input.hidden = false;
            input.focus();
          },
        },
        plus(14),
      ),
    ),
    input,
    message,
    tree,
  );

  return {
    el,
    refresh,
    setActive: (path) => {
      activePath = path;
      markActive();
    },
  };
}
