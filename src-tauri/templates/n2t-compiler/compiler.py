"""Jack compiler (Projects 10 and 11).

Project 10, syntax analyzer: writes the tokens and the parse tree as XML into
out/<Folder>/ so they can be compared with the course's files.
    python3 compiler.py --xml nand2tetris/projects/10/Square
    python3 check.py 10
Project 11, code generation: writes Name.vm next to each Name.jack.
    python3 compiler.py nand2tetris/projects/11/Seven
    python3 check.py 11

Each TODO is one step in the Lesson.
"""
import re
import sys
from pathlib import Path
from xml.sax.saxutils import escape

KEYWORDS = {
    "class", "constructor", "function", "method", "field", "static", "var",
    "int", "char", "boolean", "void", "true", "false", "null", "this",
    "let", "do", "if", "else", "while", "return",
}
SYMBOLS = set("{}()[].,;+-*/&|<>=~")


# ---- Project 10, part 1: tokenizer ----
def tokenize(source: str) -> list[tuple[str, str]]:
    """Jack code as (type, text) pairs, for example ("keyword", "class").

    Types: keyword, symbol, integerConstant, stringConstant, identifier.
    """
    # Remove /* ... */ and // comments first.
    source = re.sub(r"/\*.*?\*/", " ", source, flags=re.S)
    source = re.sub(r"//[^\n]*", " ", source)
    tokens: list[tuple[str, str]] = []
    # TODO: walk through the text and append one pair per token. A regular
    # expression with one group per type is a short way to do it, like a
    # SQL CASE with one WHEN per pattern:
    #   r'"([^"\n]*)"|(\d+)|([A-Za-z_]\w*)|(\S)'
    return tokens


def tokens_xml(tokens: list[tuple[str, str]]) -> str:
    """The NameT.xml format: <tokens>, then one line per token."""
    lines = ["<tokens>"]
    lines += [f"<{kind}> {escape(text)} </{kind}>" for kind, text in tokens]
    lines.append("</tokens>")
    return "\n".join(lines) + "\n"


# ---- Project 10, part 2: parser ----
class CompilationEngine:
    """Recursive descent: one method per grammar rule in chapter 10."""

    def __init__(self, tokens: list[tuple[str, str]]) -> None:
        self.tokens = tokens
        self.pos = 0
        self.xml: list[str] = []

    def peek(self) -> tuple[str, str]:
        return self.tokens[self.pos]

    def eat(self) -> None:
        """Write the current token as XML and move to the next one."""
        kind, text = self.tokens[self.pos]
        self.xml.append(f"<{kind}> {escape(text)} </{kind}>")
        self.pos += 1

    def compile_class(self) -> None:
        self.xml.append("<class>")
        # TODO: 'class' className '{' classVarDec* subroutineDec* '}'
        # Write compile_class_var_dec, compile_subroutine, compile_statements,
        # compile_expression and the others as separate methods, each one
        # wrapping its tokens in <ruleName> ... </ruleName>.
        self.xml.append("</class>")


# ---- Project 11: symbol table and VM code ----
class SymbolTable:
    """Name -> (type, kind, index), for one class and one subroutine."""

    # TODO: define(name, type, kind), var_count(kind), kind_of(name),
    # type_of(name), index_of(name), and start_subroutine() to clear the
    # subroutine-level names. kind is static, field, argument or local.


class VMWriter:
    """Collects VM commands: push, pop, arithmetic, label, goto, call..."""

    def __init__(self) -> None:
        self.lines: list[str] = []

    # TODO: write_push(segment, index), write_pop(segment, index),
    # write_arithmetic(command), write_label, write_goto, write_if,
    # write_call(name, n_args), write_function(name, n_vars), write_return.


def main() -> None:
    print("Hello from Hobby Hub!")
    args = sys.argv[1:]
    xml = "--xml" in args
    args = [a for a in args if a != "--xml"]
    if len(args) != 1:
        sys.exit("Usage: python3 compiler.py [--xml] path/to/Folder or File.jack")
    source = Path(args[0])
    files = sorted(source.glob("*.jack")) if source.is_dir() else [source]
    for path in files:
        tokens = tokenize(path.read_text())
        if xml:
            out = Path(__file__).parent / "out" / path.parent.name
            out.mkdir(parents=True, exist_ok=True)
            (out / f"{path.stem}T.xml").write_text(tokens_xml(tokens))
            engine = CompilationEngine(tokens)
            if tokens:
                engine.compile_class()
            (out / f"{path.stem}.xml").write_text("\n".join(engine.xml) + "\n")
            print(f"{path.name}: {len(tokens)} tokens, XML in out/{out.name}")
        else:
            # TODO (Project 11): compile with a CompilationEngine that writes
            # VM code through VMWriter instead of XML, then save it.
            vm: list[str] = []
            path.with_suffix(".vm").write_text("\n".join(vm) + "\n")
            print(f"{path.name}: wrote {path.with_suffix('.vm').name}")


if __name__ == "__main__":
    main()
