"""Advent of Code, day 1. Copy this file to day02.py for the next day."""
from pathlib import Path

INPUT = Path("inputs/day01.txt")


def part1(lines: list[str]):
    # TODO: solve part 1 and return the answer.
    return None


def part2(lines: list[str]):
    # TODO: solve part 2 once part 1 is accepted.
    return None


def main() -> None:
    if not INPUT.exists():
        print("Hello from Hobby Hub!")
        print(f"Save your puzzle input as {INPUT} first.")
        return
    lines = INPUT.read_text().splitlines()
    print(f"{len(lines)} lines of input")
    print("Part 1:", part1(lines))
    print("Part 2:", part2(lines))


if __name__ == "__main__":
    main()
