"""Hack assembler (Project 6): turns Prog.asm into Prog.hack next to it.

Run it on one file:  python3 assembler.py nand2tetris/projects/6/add/Add.asm
Test all programs:   python3 check.py 6

Each TODO is one step in the Lesson.
"""
import sys
from pathlib import Path

# Symbols every Hack program can use (chapter 6, "Predefined symbols").
PREDEFINED = {
    "SP": 0,
    "LCL": 1,
    "ARG": 2,
    "THIS": 3,
    "THAT": 4,
    "SCREEN": 16384,
    "KBD": 24576,
    **{f"R{i}": i for i in range(16)},
}

# The bits for each part of a C-instruction (dest=comp;jump), from the
# tables in chapter 6. One entry each to show the shape; add the rest.
COMP = {
    "0": "0101010",  # a bit + c1..c6
    # TODO: the other 27 comp entries, for example "D+1", "M", "D&A"
}
DEST = {
    "": "000",
    # TODO: M, D, DM (also written MD), A, AM, AD, ADM
}
JUMP = {
    "": "000",
    # TODO: JGT, JEQ, JGE, JLT, JNE, JLE, JMP
}


def clean(line: str) -> str:
    """The instruction on a line, without comments or spaces: 'D=M // x' -> 'D=M'."""
    return line.split("//")[0].replace(" ", "").strip()


def read_instructions(path: Path) -> list[str]:
    """Every instruction and (LABEL) in the file, in order."""
    lines = (clean(line) for line in path.read_text().splitlines())
    return [line for line in lines if line]


def collect_labels(instructions: list[str]) -> dict[str, int]:
    """First pass: the predefined symbols plus each (LABEL)'s address."""
    symbols = dict(PREDEFINED)
    # TODO: walk the instructions, counting only real ones (not labels).
    # A (LABEL) gets the address of the instruction after it.
    return symbols


def translate(instruction: str, symbols: dict[str, int]) -> str:
    """Second pass: one instruction as 16 binary digits."""
    if instruction.startswith("@"):
        # TODO: @21 -> 0000000000010101. f"{21:016b}" writes a number in binary.
        # TODO: later, @name: look the name up in symbols; a new name is a
        # variable and gets the next free address, starting at 16.
        return ""
    # TODO: split dest=comp;jump (dest and jump may be missing) and join
    # "111" + COMP[comp] + DEST[dest] + JUMP[jump].
    return ""


def main() -> None:
    print("Hello from Hobby Hub!")
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 assembler.py path/to/Prog.asm")
    source = Path(sys.argv[1])
    instructions = read_instructions(source)
    print(f"Read {len(instructions)} lines of code from {source.name}")
    symbols = collect_labels(instructions)
    binary = [translate(i, symbols) for i in instructions if not i.startswith("(")]
    target = source.with_suffix(".hack")
    target.write_text("\n".join(binary) + "\n")
    print(f"Wrote {target}")


if __name__ == "__main__":
    main()
