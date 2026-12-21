"""Tests your Nand2Tetris code with the course's own files and tools.

    python3 check.py 6    assembler.py against the official assembler
    python3 check.py 7    vm_translator.py, Project 7 tests in the CPU emulator
    python3 check.py 8    vm_translator.py, Project 8 tests
    python3 check.py 10   compiler.py --xml against the supplied XML files
    python3 check.py 11   compiler.py on every Project 11 program
    python3 check.py 12   compiles each OS class into its test folder

You do not need to change this file.
"""
from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
TOOLS = HERE / "nand2tetris" / "tools"
PROJECTS = HERE / "nand2tetris" / "projects"
SUCCESS = "Comparison ended successfully"


def run(argv: list[str]) -> tuple[bool, str]:
    """Run a command in this folder; True when it exits 0, with its output."""
    done = subprocess.run(argv, cwd=HERE, capture_output=True, text=True)
    return done.returncode == 0, (done.stdout + done.stderr).strip()


def tool(name: str, *args: Path) -> str:
    """Run one of the course tools, such as tools/CPUEmulator.sh."""
    return run(["bash", str(TOOLS / f"{name}.sh"), *map(str, args)])[1]


def mine(script: str, *args: str | Path) -> tuple[bool, str]:
    return run([sys.executable, str(HERE / script), *map(str, args)])


def last_line(text: str) -> str:
    lines = [line for line in text.splitlines() if line.strip()]
    return lines[-1] if lines else "no output"


def first_difference(yours: Path, expected: Path) -> str:
    """'' when both files match, ignoring spaces; else the first differing line."""
    if not yours.exists():
        return f"{yours.relative_to(HERE)} was not written"
    a = [line.replace(" ", "").strip() for line in yours.read_text().splitlines()]
    b = [line.replace(" ", "").strip() for line in expected.read_text().splitlines()]
    a = [line for line in a if line]
    b = [line for line in b if line]
    for n, (x, y) in enumerate(zip(a, b), start=1):
        if x != y:
            return f"line {n}: yours is {x}, expected {y}"
    if len(a) != len(b):
        return f"yours has {len(a)} lines, expected {len(b)}"
    return ""


def report(name: str, problem: str) -> bool:
    print(f"{'PASS' if not problem else 'FAIL'}  {name}")
    if problem:
        print(f"      {problem}")
    return not problem


def check_assembler() -> list[bool]:
    results = []
    # The course tools cut file names at the first dot, so no dotted folders here.
    expected_dir = HERE / "out" / "official" / "6"
    expected_dir.mkdir(parents=True, exist_ok=True)
    for folder, name in [("add", "Add"), ("max", "MaxL"), ("max", "Max"), ("rect", "RectL"),
                         ("rect", "Rect"), ("pong", "PongL"), ("pong", "Pong")]:
        source = PROJECTS / "6" / folder / f"{name}.asm"
        # The official assembler writes its answer next to a copy, so your
        # Prog.hack next to the original is never overwritten.
        copy = expected_dir / source.name
        shutil.copy(source, copy)
        tool("Assembler", copy)
        ok, out = mine("assembler.py", source)
        problem = "" if ok else last_line(out)
        results.append(report(name, problem or first_difference(source.with_suffix(".hack"), copy.with_suffix(".hack"))))
    return results


def cpu_test(script_dir: Path, translate: Path) -> bool:
    """Translate, then run the folder's .tst script in the CPU emulator."""
    ok, out = mine("vm_translator.py", translate)
    if not ok:
        return report(script_dir.name, last_line(out))
    result = tool("CPUEmulator", script_dir / f"{script_dir.name}.tst")
    return report(script_dir.name, "" if SUCCESS in result else last_line(result))


def check_vm(project: str) -> list[bool]:
    base = PROJECTS / project
    if project == "7":
        tests = ["StackArithmetic/SimpleAdd", "StackArithmetic/StackTest", "MemoryAccess/BasicTest",
                 "MemoryAccess/PointerTest", "MemoryAccess/StaticTest"]
        return [cpu_test(base / t, base / t / f"{Path(t).name}.vm") for t in tests]
    files = ["ProgramFlow/BasicLoop", "ProgramFlow/FibonacciSeries", "FunctionCalls/SimpleFunction"]
    folders = ["FunctionCalls/NestedCall", "FunctionCalls/FibonacciElement", "FunctionCalls/StaticsTest"]
    results = [cpu_test(base / t, base / t / f"{Path(t).name}.vm") for t in files]
    return results + [cpu_test(base / t, base / t) for t in folders]


def check_analyzer() -> list[bool]:
    results = []
    for folder in ["ArrayTest", "ExpressionLessSquare", "Square"]:
        source = PROJECTS / "10" / folder
        ok, out = mine("compiler.py", "--xml", source)
        if not ok:
            results.append(report(folder, last_line(out)))
            continue
        for jack in sorted(source.glob("*.jack")):
            for suffix in ["T.xml", ".xml"]:
                expected = source / f"{jack.stem}{suffix}"
                yours = HERE / "out" / folder / expected.name
                results.append(report(f"{folder}/{expected.name}", first_difference(yours, expected)))
    return results


def check_compiler() -> list[bool]:
    results = []
    for folder in ["Seven", "ConvertToBin", "Square", "Average", "Pong", "ComplexArrays"]:
        source = PROJECTS / "11" / folder
        ok, out = mine("compiler.py", source)
        empty = [p.name for p in source.glob("*.vm") if not p.read_text().strip()]
        problem = last_line(out) if not ok else (f"empty: {', '.join(empty)}" if empty else "")
        results.append(report(folder, problem))
    print("\nThese tests only check that every file compiled. Run each program in the VM")
    print("emulator to see it work: bash nand2tetris/tools/VMEmulator.sh, then File > Load Program.")
    return results


def check_os() -> list[bool]:
    """Copy each OS class into its Test folder and compile that folder.

    The course's OS tests run in the VM emulator window, which fills in the
    classes you have not written yet; its batch mode cannot do that.
    """
    results = []
    for name in ["Math", "Memory", "Array", "String", "Output", "Screen", "Keyboard", "Sys"]:
        test = PROJECTS / "12" / f"{name}Test"
        shutil.copy(PROJECTS / "12" / f"{name}.jack", test / f"{name}.jack")
        compiled_vm = test / f"{name}.vm"
        compiled_vm.unlink(missing_ok=True)
        compiled = tool("JackCompiler", test)
        errors = [line for line in compiled.splitlines() if line.startswith("In ")]
        problem = "" if compiled_vm.exists() else (errors[0] if errors else last_line(compiled))
        results.append(report(f"{name} compiled into {test.name}", problem))
    print("\nNow run a test in the VM emulator: bash nand2tetris/tools/VMEmulator.sh, then")
    print("File > Load Program and pick the Test folder. MathTest, MemoryTest and ArrayTest")
    print("also have a script: File > Load Script, pick the .tst file and press Run. The")
    print("others draw on the screen; compare it with the picture in the folder.")
    return results


CHECKS = {"6": check_assembler, "7": lambda: check_vm("7"), "8": lambda: check_vm("8"),
          "10": check_analyzer, "11": check_compiler, "12": check_os}


def main() -> None:
    if len(sys.argv) != 2 or sys.argv[1] not in CHECKS:
        sys.exit(f"Usage: python3 check.py {{{','.join(CHECKS)}}}")
    if not TOOLS.exists():
        sys.exit("nand2tetris/ is missing: start a Part II project in Hobby Hub to download it.")
    results = CHECKS[sys.argv[1]]()
    print(f"\n{sum(results)} of {len(results)} passed")


if __name__ == "__main__":
    main()
