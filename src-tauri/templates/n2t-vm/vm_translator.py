"""VM translator (Projects 7 and 8): turns VM code into Hack assembly.

One file:   python3 vm_translator.py nand2tetris/projects/7/StackArithmetic/SimpleAdd/SimpleAdd.vm
            writes SimpleAdd.asm next to it.
A folder:   python3 vm_translator.py nand2tetris/projects/8/FunctionCalls/FibonacciElement
            translates every .vm file in it into FibonacciElement/FibonacciElement.asm.
Test:       python3 check.py 7   (then 8)

Each TODO is one step in the Lesson. Project 7 fills in the first two
functions; Project 8 fills in the rest.
"""
import sys
from pathlib import Path

# Where each memory segment's base address lives (chapter 7).
SEGMENT_POINTERS = {"local": "LCL", "argument": "ARG", "this": "THIS", "that": "THAT"}


class CodeWriter:
    def __init__(self) -> None:
        self.lines: list[str] = []
        self.file_name = ""  # the .vm file being translated, for static variables
        self.label_count = 0  # makes labels such as EQ_TRUE_3 unique

    def emit(self, *asm: str) -> None:
        self.lines.extend(asm)

    # ---- Project 7 ----
    def arithmetic(self, command: str) -> None:
        """add, sub, neg, eq, gt, lt, and, or, not."""
        self.emit(f"// {command}")
        # TODO: add pops two values and pushes their sum. In assembly:
        #   @SP / AM=M-1 / D=M / A=A-1 / M=D+M
        # TODO: eq, gt and lt push -1 (true) or 0 (false); they need a jump
        # and a unique label, built with self.label_count.

    def push_pop(self, command: str, segment: str, index: int) -> None:
        """push/pop constant, local, argument, this, that, temp, pointer, static."""
        self.emit(f"// {command} {segment} {index}")
        # TODO: push constant 7 -> @7 / D=A / @SP / A=M / M=D / @SP / M=M+1
        # TODO: local/argument/this/that use SEGMENT_POINTERS; temp is RAM 5-12;
        # pointer 0/1 is THIS/THAT; static i is the symbol f"{self.file_name}.{i}".

    # ---- Project 8 ----
    def label(self, name: str) -> None:
        self.emit(f"// label {name}")
        # TODO: (name), prefixed with the current function name so it is unique.

    def goto(self, name: str) -> None:
        self.emit(f"// goto {name}")
        # TODO: an unconditional jump.

    def if_goto(self, name: str) -> None:
        self.emit(f"// if-goto {name}")
        # TODO: pop the top of the stack and jump if it is not 0.

    def function(self, name: str, n_vars: int) -> None:
        self.emit(f"// function {name} {n_vars}")
        # TODO: (name), then push 0 n_vars times.

    def call(self, name: str, n_args: int) -> None:
        self.emit(f"// call {name} {n_args}")
        # TODO: push the return address, LCL, ARG, THIS and THAT, then set
        # ARG and LCL, jump to name, and write the return-address label.

    def return_(self) -> None:
        self.emit("// return")
        # TODO: chapter 8's return steps: frame = LCL, return address =
        # *(frame-5), *ARG = pop(), SP = ARG+1, restore THAT, THIS, ARG, LCL, jump.

    def bootstrap(self) -> None:
        """Only for folders: SP=256, then call Sys.init."""
        self.emit("// bootstrap")
        # TODO: @256 / D=A / @SP / M=D, then self.call("Sys.init", 0).


def translate_file(path: Path, writer: CodeWriter) -> None:
    writer.file_name = path.stem
    for raw in path.read_text().splitlines():
        words = raw.split("//")[0].split()
        if not words:
            continue
        command, args = words[0], words[1:]
        if command in ("push", "pop"):
            writer.push_pop(command, args[0], int(args[1]))
        elif command == "label":
            writer.label(args[0])
        elif command == "goto":
            writer.goto(args[0])
        elif command == "if-goto":
            writer.if_goto(args[0])
        elif command == "function":
            writer.function(args[0], int(args[1]))
        elif command == "call":
            writer.call(args[0], int(args[1]))
        elif command == "return":
            writer.return_()
        else:
            writer.arithmetic(command)


def main() -> None:
    print("Hello from Hobby Hub!")
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 vm_translator.py path/to/File.vm or path/to/Folder")
    source = Path(sys.argv[1])
    writer = CodeWriter()
    if source.is_dir():
        files = sorted(source.glob("*.vm"))
        target = source / f"{source.name}.asm"
        writer.bootstrap()
    else:
        files = [source]
        target = source.with_suffix(".asm")
    for path in files:
        translate_file(path, writer)
    target.write_text("\n".join(writer.lines) + "\n")
    print(f"Translated {len(files)} file(s) into {target}")


if __name__ == "__main__":
    main()
