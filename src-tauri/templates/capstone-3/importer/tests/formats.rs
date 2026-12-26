//! Part 3: what `parse` must do with the two banks' exports. The files are
//! made up, as in data/make-sample.py.
use importer::{parse, LineError, Row};

fn row(date: &str, description: &str, amount_cents: i64) -> Row {
    Row {
        date: date.into(),
        description: description.into(),
        amount_cents,
    }
}

#[test]
fn bank_a_rows_are_read() {
    let text = "Date,Description,Amount\n\
                2025-01-03,\"Pizza Corner, Main St\",-12.50\n\
                2025-01-04,SALARY EXAMPLE EMPLOYER LTD,2500.00\n\
                2025-01-05,Cafe Aroma,-0.95\n";
    let parsed = parse(text).unwrap();
    assert_eq!(parsed.format, "bank-a");
    assert_eq!(
        parsed.rows,
        [
            row("2025-01-03", "Pizza Corner, Main St", -1250),
            row("2025-01-04", "SALARY EXAMPLE EMPLOYER LTD", 250000),
            row("2025-01-05", "Cafe Aroma", -95),
        ]
    );
    assert!(parsed.errors.is_empty());
}

#[test]
fn bank_b_dates_decimal_commas_and_parentheses() {
    let text = "Booking date;Text;Amount\n\
                03.01.2025;CORNER GROCER;(23,10)\n\
                01.02.2025;SALARY EXAMPLE EMPLOYER LTD;2.531,98\n\
                02.02.2025;Rent, Flat 2;(1.100,00)\n";
    let parsed = parse(text).unwrap();
    assert_eq!(parsed.format, "bank-b");
    assert_eq!(
        parsed.rows,
        [
            row("2025-01-03", "CORNER GROCER", -2310),
            row("2025-02-01", "SALARY EXAMPLE EMPLOYER LTD", 253198),
            row("2025-02-02", "Rent, Flat 2", -110000),
        ]
    );
}

#[test]
fn a_bad_line_is_reported_and_the_others_are_still_read() {
    let text = "Date,Description,Amount\n\
                2025-01-03,Cafe Aroma,-3.40\n\
                2025-13-01,Cafe Aroma,-3.40\n\
                2025-01-04,Cafe Aroma,three\n\
                2025-01-05,Cafe Aroma\n\
                2025-01-06,Cafe Aroma,-3.40\n";
    let parsed = parse(text).unwrap();
    assert_eq!(parsed.rows.len(), 2);
    let lines: Vec<usize> = parsed.errors.iter().map(|e| e.line).collect();
    assert_eq!(lines, [3, 4, 5]);
    for LineError { line, message } in &parsed.errors {
        assert!(!message.is_empty(), "line {line} has no message");
    }
    assert!(parsed.errors[0].message.contains("date"), "{:?}", parsed.errors[0]);
    assert!(parsed.errors[1].message.contains("amount"), "{:?}", parsed.errors[1]);
}

#[test]
fn an_unknown_header_is_an_error() {
    assert!(parse("When,What,How much\n2025-01-03,x,1\n").is_err());
    assert!(parse("").is_err());
}

#[test]
fn blank_lines_windows_line_endings_and_a_byte_order_mark_are_fine() {
    let text = "\u{feff}Date,Description,Amount\r\n\r\n2025-01-03,Cafe Aroma,-3.40\r\n\r\n";
    let parsed = parse(text).unwrap();
    assert_eq!(parsed.rows, [row("2025-01-03", "Cafe Aroma", -340)]);
    assert!(parsed.errors.is_empty());
}

#[test]
fn amounts_are_whole_cents() {
    let text = "Date,Description,Amount\n\
                2025-01-03,Cafe Aroma,-3.4\n\
                2025-01-03,Cafe Aroma,-3.405\n\
                2025-01-03,Cafe Aroma,12\n\
                2025-01-03,Cafe Aroma,--3.40\n";
    let parsed = parse(text).unwrap();
    assert_eq!(
        parsed.rows,
        [row("2025-01-03", "Cafe Aroma", -340), row("2025-01-03", "Cafe Aroma", 1200)]
    );
    let lines: Vec<usize> = parsed.errors.iter().map(|e| e.line).collect();
    assert_eq!(lines, [3, 5]);
}
