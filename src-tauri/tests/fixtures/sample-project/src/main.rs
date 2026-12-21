// Tiny word counter: reads text from stdin and prints the five most
// common words. Used as a fixture for the "Understand my code" live test.
use std::collections::HashMap;
use std::io::Read;

fn count_words(text: &str) -> HashMap<String, usize> {
    let mut counts = HashMap::new();
    for word in text.split_whitespace() {
        let word = word
            .trim_matches(|c: char| !c.is_alphanumeric())
            .to_lowercase();
        if !word.is_empty() {
            *counts.entry(word).or_insert(0) += 1;
        }
    }
    counts
}

fn main() {
    let mut text = String::new();
    std::io::stdin().read_to_string(&mut text).unwrap();
    let mut top: Vec<_> = count_words(&text).into_iter().collect();
    top.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    for (word, n) in top.into_iter().take(5) {
        println!("{n:>4} {word}");
    }
}
