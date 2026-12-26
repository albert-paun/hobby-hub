// Part 5: `cargo test` runs these on this Mac, without WebAssembly.
use csv_stats::{summarize, HEADER};

fn csv(lines: &[&str]) -> String {
    let mut text = format!("{HEADER}\n");
    for line in lines {
        text.push_str(line);
        text.push('\n');
    }
    text
}

#[test]
fn summarize_counts_rows_stations_and_means() {
    let text = csv(&[
        "HILL1,2025-01-01T00:00:00Z,-2.0,0.5",
        "HILL1,2025-01-01T01:00:00Z,4.0,0.0",
        "HARB2,2025-01-01T00:00:00Z,7.0,1.5",
    ]);
    let s = summarize(&text).unwrap();
    assert_eq!(s.rows, 3);
    assert_eq!(s.stations, 2);
    assert!((s.mean_c - 3.0).abs() < 1e-9, "mean {}", s.mean_c);
    assert_eq!((s.min_c, s.max_c), (-2.0, 7.0));
    assert!((s.rainfall_mm - 2.0).abs() < 1e-9, "rainfall {}", s.rainfall_mm);
}

#[test]
fn blank_lines_and_a_missing_last_newline_are_fine() {
    let text = format!("{HEADER}\n\nHILL1,2025-01-01T00:00:00Z,1.5,0.0\n\nHILL1,2025-01-01T01:00:00Z,2.5,0.0");
    let s = summarize(&text).unwrap();
    assert_eq!(s.rows, 2);
    assert!((s.mean_c - 2.0).abs() < 1e-9);
}

#[test]
fn a_bad_number_names_its_line() {
    let text = csv(&["HILL1,2025-01-01T00:00:00Z,1.5,0.0", "HILL1,2025-01-01T01:00:00Z,warm,0.0"]);
    let err = summarize(&text).unwrap_err();
    assert!(err.starts_with("line 3:"), "{err}");
    assert!(err.contains("temperature_c"), "{err}");
}

#[test]
fn a_short_line_names_its_line() {
    let text = csv(&["HILL1,2025-01-01T00:00:00Z,1.5"]);
    let err = summarize(&text).unwrap_err();
    assert!(err.starts_with("line 2:"), "{err}");
}

#[test]
fn the_header_must_come_first() {
    let err = summarize("code,when,temp,rain\nHILL1,2025-01-01T00:00:00Z,1.5,0.0\n").unwrap_err();
    assert!(err.starts_with("line 1:"), "{err}");
}

#[test]
fn a_file_with_no_readings_is_an_error() {
    let err = summarize(&csv(&[])).unwrap_err();
    assert!(err.contains("no readings"), "{err}");
}
