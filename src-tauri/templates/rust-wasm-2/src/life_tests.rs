// Tests for the Universe from Implementing Life, run on this Mac with
// `cargo test`. Add `#[cfg(test)] mod life_tests;` to src/lib.rs to use them.
// A child module may read Universe's private fields, so these tests build
// small universes directly.
use super::*;

fn universe(width: u32, height: u32, alive: &[(u32, u32)]) -> Universe {
    let mut cells = vec![Cell::Dead; (width * height) as usize];
    for &(row, col) in alive {
        cells[(row * width + col) as usize] = Cell::Alive;
    }
    Universe {
        width,
        height,
        cells,
    }
}

fn alive(u: &Universe) -> Vec<(u32, u32)> {
    let mut out = Vec::new();
    for row in 0..u.height {
        for col in 0..u.width {
            if u.cells[u.get_index(row, col)] == Cell::Alive {
                out.push((row, col));
            }
        }
    }
    out
}

#[test]
fn blinker_turns_from_vertical_to_horizontal() {
    let mut u = universe(5, 5, &[(1, 2), (2, 2), (3, 2)]);
    u.tick();
    assert_eq!(alive(&u), [(2, 1), (2, 2), (2, 3)]);
    u.tick();
    assert_eq!(alive(&u), [(1, 2), (2, 2), (3, 2)]);
}

#[test]
fn neighbors_wrap_around_the_edges() {
    let u = universe(5, 5, &[(0, 4), (4, 0), (4, 4)]);
    assert_eq!(u.live_neighbor_count(0, 0), 3);
    assert_eq!(u.live_neighbor_count(2, 2), 0);
}

#[test]
fn display_draws_one_line_per_row() {
    let u = universe(3, 2, &[(0, 1)]);
    assert_eq!(u.to_string(), "◻◼◻\n◻◻◻\n");
}
