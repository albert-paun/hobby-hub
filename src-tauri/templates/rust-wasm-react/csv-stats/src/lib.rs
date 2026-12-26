// Part 5: a CSV parser for the Weather API's readings, compiled to
// WebAssembly. tests/summary.rs says what `summarize` must do; the steps
// add `summary` and `temperatures` for JavaScript.
use serde::Serialize;

/// What a readings CSV adds up to.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub rows: u32,
    pub stations: u32,
    pub mean_c: f64,
    pub min_c: f64,
    pub max_c: f64,
    pub rainfall_mm: f64,
}

/// The header every readings CSV starts with.
pub const HEADER: &str = "station_code,taken_at,temperature_c,rainfall_mm";

/// The summary of a readings CSV, or "line N: what is wrong".
pub fn summarize(_text: &str) -> Result<Summary, String> {
    // Replace this with the parser.
    Err("summarize is not written yet".to_string())
}
