//! Reads bank CSV exports into transactions, natively for the tests and as
//! WebAssembly for the web app's import page. Part 3 of the course writes
//! `parse`; until then it knows no format.
use serde::Serialize;
use wasm_bindgen::prelude::*;

/// One transaction, as the API's POST /imports takes it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Row {
    /// An ISO date, such as 2025-01-31.
    pub date: String,
    pub description: String,
    /// Whole cents, negative for money going out.
    pub amount_cents: i64,
}

/// A line that could not be read, numbered from 1 as an editor shows it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LineError {
    pub line: usize,
    pub message: String,
}

/// What a file held: its format, the rows read and the lines that failed.
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
pub struct Parsed {
    pub format: String,
    pub rows: Vec<Row>,
    pub errors: Vec<LineError>,
}

/// Reads a CSV export. An unknown first line is an error; a bad line later
/// in the file goes into `errors` and the other lines are still read.
pub fn parse(text: &str) -> Result<Parsed, String> {
    let header = text.lines().next().unwrap_or("");
    Err(format!("unknown format: the first line is {header:?}"))
}

/// `parse` for JavaScript: the Parsed value as a plain object, or an Error.
#[wasm_bindgen(js_name = parseCsv)]
pub fn parse_csv(text: &str) -> Result<JsValue, JsError> {
    let parsed = parse(text).map_err(|e| JsError::new(&e))?;
    Ok(serde_wasm_bindgen::to_value(&parsed)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unknown_first_line_is_an_error() {
        let e = parse("Name,Value\nx,1\n").unwrap_err();
        assert!(e.contains("Name,Value"), "{e}");
    }
}
