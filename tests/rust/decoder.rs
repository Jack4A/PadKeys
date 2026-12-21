// Test-only decoder for candidate parity and isolated Shell measurements.
// Reads build.py's compact page directory and checks every candidate in order.
use std::collections::{HashMap, VecDeque};
use std::fs::{self, File};
use std::io::{self, BufRead, Write};
use std::os::unix::fs::FileExt;
use std::path::PathBuf;

type Path = (usize, String);

struct Decoder {
    file: File,
    pages: Vec<(String, u64, usize)>,
    blocks: VecDeque<(usize, String)>,
    cache: HashMap<String, Vec<Path>>,
    fifo: VecDeque<String>,
    partial: HashMap<String, Vec<String>>,
    prefix: String,
    best: Vec<Vec<Path>>,
}

impl Decoder {
    fn new(dir: PathBuf) -> Self {
        // This fixture only accepts the exact ASCII format emitted by build.py.
        let raw = fs::read_to_string(dir.join("t9.pages")).unwrap();
        let pages = raw
            .trim()
            .strip_prefix("[[")
            .unwrap()
            .strip_suffix("]]")
            .unwrap()
            .split("],[")
            .map(|row| {
                let mut fields = row.split(',');
                let code = fields.next().unwrap().trim_matches('"');
                let offset = fields.next().unwrap().parse().unwrap();
                let length = fields.next().unwrap().parse().unwrap();
                assert!(length <= 8192 && code.bytes().all(|b| b.is_ascii_digit()));
                (code.to_owned(), offset, length)
            })
            .collect();
        Self {
            file: File::open(dir.join("t9.idx")).unwrap(),
            pages,
            blocks: VecDeque::new(),
            cache: HashMap::new(),
            fifo: VecDeque::new(),
            partial: HashMap::new(),
            prefix: String::new(),
            best: vec![vec![(0, String::new())]],
        }
    }

    fn lookup(&mut self, code: &str) -> Vec<Path> {
        if let Some(hit) = self.cache.get(code) {
            return hit.clone();
        }
        let n = self
            .pages
            .partition_point(|row| row.0.as_str() <= code)
            .saturating_sub(1);
        let block = if let Some(i) = self.blocks.iter().position(|b| b.0 == n) {
            self.blocks.remove(i).unwrap()
        } else {
            if self.blocks.len() == 32 {
                self.blocks.pop_front();
            }
            let (_, off, size) = self.pages[n];
            let mut buf = vec![0; size];
            self.file.read_exact_at(&mut buf, off).unwrap();
            (n, String::from_utf8(buf).unwrap())
        };
        let mut result = vec![];
        for line in block.1.lines() {
            let (key, words) = line.split_once('\t').unwrap();
            if key == code {
                for entry in words.split(',') {
                    let (cost, py) = entry.split_once(':').unwrap();
                    result.push((cost.parse().unwrap(), py.to_owned()));
                }
                break;
            }
            if key > code {
                break;
            }
        }
        self.blocks.push_back(block);
        if self.fifo.len() == 512 {
            self.cache.remove(&self.fifo.pop_front().unwrap());
        }
        self.fifo.push_back(code.to_owned());
        self.cache.insert(code.to_owned(), result.clone());
        result
    }

    fn decode(&mut self, code: &str) -> String {
        let common = self
            .prefix
            .bytes()
            .zip(code.bytes())
            .take_while(|(a, b)| a == b)
            .count()
            .min(code.len().saturating_sub(1));
        self.best.truncate(common + 1);
        self.prefix.truncate(common);
        for end in common + 1..=code.len() {
            let last = end == code.len();
            let mut options = HashMap::new();
            for i in end.saturating_sub(26)..end {
                let part = &code[i..end];
                let mut words = self.lookup(part);
                if last || words.is_empty() {
                    if let Some(values) = self.partial.get(part) {
                        let base = if last { 112 } else { 240 };
                        words.extend(
                            values
                                .iter()
                                .enumerate()
                                .map(|(k, py)| (base + k, py.clone())),
                        );
                    }
                }
                for (prev, head) in &self.best[i] {
                    for (cost, word) in &words {
                        let py = if head.is_empty() {
                            word.clone()
                        } else {
                            format!("{head} {word}")
                        };
                        // Match JS Map insertion order on cost ties.
                        let order = options.len();
                        let score = options.entry(py).or_insert((usize::MAX, order));
                        score.0 = score.0.min(prev + cost);
                    }
                }
            }
            let mut ranked: Vec<_> = options.into_iter().collect();
            ranked.sort_unstable_by_key(|row| row.1);
            if last {
                return ranked
                    .into_iter()
                    .take(24)
                    .map(|row| row.0)
                    .collect::<Vec<_>>()
                    .join(",");
            }
            self.best.push(
                ranked
                    .into_iter()
                    .take(5)
                    .map(|(py, (cost, _))| (cost, py))
                    .collect(),
            );
            self.prefix.push_str(&code[end - 1..end]);
        }
        String::new()
    }
}

fn measure(stage: &str) {
    let stats = fs::read_to_string("/proc/self/smaps_rollup").unwrap();
    for line in stats
        .lines()
        .filter(|l| l.starts_with("Pss:") || l.starts_with("Pss_Anon:"))
    {
        eprintln!("{stage} {line}");
    }
}

fn main() {
    let worker = std::env::args_os().nth(2).as_deref() == Some("--worker".as_ref());
    measure("rust-start");
    let mut decoder = Decoder::new(std::env::args_os().nth(1).unwrap().into());
    let mut count = 0;
    for row in io::stdin().lock().lines() {
        let row = row.unwrap();
        let (code, expected) = row.split_once('\t').unwrap();
        if let Some(key) = code.strip_prefix('#') {
            decoder.partial.insert(
                key.to_owned(),
                expected.split(',').map(str::to_owned).collect(),
            );
        } else if code == "@phrases" {
            measure("rust-phrases");
        } else {
            assert!(code.len() <= 32 && code.is_ascii());
            let answer = decoder.decode(code);
            if worker {
                println!("{answer}");
                io::stdout().flush().unwrap();
            } else {
                assert_eq!(answer, expected, "mismatch at {code}");
            }
            count += 1;
        }
    }
    if worker {
        return;
    }
    assert!(count > 0);
    measure("rust-long");
    println!("PASS {count} ordered candidate lists");
}
