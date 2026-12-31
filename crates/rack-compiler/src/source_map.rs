use serde_json::{Value, json};

pub(crate) struct Edit {
    pub offset: u32,
    pub text: String,
}

pub(crate) fn apply_edits(source: &str, filename: &str, mut edits: Vec<Edit>) -> (String, Value) {
    edits.sort_by_key(|edit| edit.offset);
    let mut edits = edits.into_iter().peekable();
    let mut output = String::with_capacity(source.len());
    let mut map = Mappings::default();
    let mut line = 0;
    let mut column = 0;

    for (offset, character) in source.char_indices() {
        while edits
            .peek()
            .is_some_and(|edit| edit.offset as usize == offset)
        {
            let edit = edits.next().expect("peeked edit");
            for inserted in edit.text.chars() {
                map.advance(inserted);
            }
            output.push_str(&edit.text);
        }
        if character != '\n' {
            map.segment(line, column);
            column += character.len_utf16() as i64;
        } else {
            line += 1;
            column = 0;
        }
        map.advance(character);
        output.push(character);
    }
    for edit in edits {
        debug_assert_eq!(edit.offset as usize, source.len());
        for inserted in edit.text.chars() {
            map.advance(inserted);
        }
        output.push_str(&edit.text);
    }

    let map = json!({
        "version": 3,
        "sources": [filename],
        "sourcesContent": [source],
        "names": [],
        "mappings": map.encoded,
    });
    (output, map)
}

#[derive(Default)]
struct Mappings {
    encoded: String,
    generated_column: i64,
    previous_generated_column: i64,
    previous_source_line: i64,
    previous_source_column: i64,
    has_segment: bool,
}

impl Mappings {
    fn advance(&mut self, character: char) {
        if character == '\n' {
            self.encoded.push(';');
            self.generated_column = 0;
            self.previous_generated_column = 0;
            self.has_segment = false;
        } else {
            self.generated_column += character.len_utf16() as i64;
        }
    }

    fn segment(&mut self, line: i64, column: i64) {
        if self.has_segment {
            self.encoded.push(',');
        }
        vlq(
            &mut self.encoded,
            self.generated_column - self.previous_generated_column,
        );
        vlq(&mut self.encoded, 0);
        vlq(&mut self.encoded, line - self.previous_source_line);
        vlq(&mut self.encoded, column - self.previous_source_column);
        self.previous_generated_column = self.generated_column;
        self.previous_source_line = line;
        self.previous_source_column = column;
        self.has_segment = true;
    }
}

fn vlq(output: &mut String, value: i64) {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut bits = (value.unsigned_abs() << 1) | u64::from(value < 0);
    while bits >= 32 {
        output.push(ALPHABET[((bits & 31) | 32) as usize] as char);
        bits >>= 5;
    }
    output.push(ALPHABET[bits as usize] as char);
}
