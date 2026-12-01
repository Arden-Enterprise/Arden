const punctuation = {
    "‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'",
    "“": "\"", "”": "\"", "„": "\"", "″": "\"",
    "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "−": "-",
    "…": "...", " ": " ",
};
function normalizedCharacters(character) {
    return (punctuation[character] ?? character).normalize("NFKC").toLocaleLowerCase().replace(/[\s­​-‍﻿]/gu, "");
}
function compact(text) {
    let value = "";
    for (const character of text)
        value += normalizedCharacters(character);
    return value;
}
/** Shortest quote prefix still worth locating when the whole quote is not on one page. */
const minimumPartialLength = 24;
function locateInSegments(segments) {
    let haystack = "";
    const positions = [];
    segments.forEach((segment, index) => {
        let offset = 0;
        for (const character of segment) {
            const normalized = normalizedCharacters(character);
            haystack += normalized;
            // String#indexOf and DOM text offsets use UTF-16 code units, not code points.
            for (let unit = 0; unit < normalized.length; unit++) {
                positions.push({ segment: index, offset });
            }
            offset += character.length;
        }
    });
    return (target, complete, unique = false) => {
        if (!target)
            return null;
        const index = haystack.indexOf(target);
        if (index < 0 || (unique && haystack.indexOf(target, index + 1) !== -1))
            return null;
        const first = positions[index], last = positions[index + target.length - 1];
        const lastCharacter = segments[last.segment].codePointAt(last.offset);
        return { start: first, end: { segment: last.segment, offset: last.offset + (lastCharacter > 0xffff ? 2 : 1) }, complete };
    };
}
function locatePrefix(needle, locate) {
    // A chunk can continue onto the next page; highlighting its opening still shows the reader where it starts.
    for (const length of [160, 80, minimumPartialLength]) {
        if (needle.length <= length)
            continue;
        const partial = locate(needle.slice(0, length), false);
        if (partial)
            return partial;
    }
    return null;
}
export function findQuoteInSegments(segments, quote) {
    const needle = compact(quote);
    if (!needle)
        return null;
    const locate = locateInSegments(segments);
    return locate(needle, true) ?? locatePrefix(needle, locate);
}
function orderedLineMatches(lines) {
    // A heading or column can move in the text layer. Keep the strongest ordered run of exact,
    // unique matches and leave moved or ambiguous lines unmarked.
    const chains = lines.map(line => ({ total: line.length, previous: -1 }));
    let best = 0;
    for (let index = 1; index < lines.length; index++) {
        const current = lines[index];
        for (let earlier = 0; earlier < index; earlier++) {
            const end = lines[earlier].match.end;
            const start = current.match.start;
            const follows = end.segment < start.segment || (end.segment === start.segment && end.offset <= start.offset);
            const total = chains[earlier].total + current.length;
            if (follows && total > chains[index].total)
                chains[index] = { total, previous: earlier };
        }
        if (chains[index].total > chains[best].total)
            best = index;
    }
    const ordered = [];
    for (let index = best; index >= 0 && index < lines.length; index = chains[index].previous) {
        ordered.push(lines[index]);
    }
    return ordered.reverse();
}
/** The same PDF page can expose table cells or headings between lines in its rendered text order. */
export function findPageQuoteMatches(segments, quote) {
    const needle = compact(quote);
    if (!needle)
        return [];
    const locate = locateInSegments(segments);
    const whole = locate(needle, true);
    if (whole)
        return [whole];
    const lines = quote.split(/\r?\n/).map(compact).filter(line => line.length >= 12);
    const matched = lines.flatMap(line => {
        const match = locate(line, false, true);
        return match ? [{ match, length: line.length }] : [];
    });
    const ordered = orderedLineMatches(matched);
    // Require multiple unique, ordered lines covering most of the quote. Leave layout-only gaps unpainted.
    if (ordered.length >= 2 && ordered.reduce((size, line) => size + line.length, 0) / needle.length >= 0.6) {
        return ordered.map(line => line.match);
    }
    const prefix = locatePrefix(needle, locate);
    return prefix ? [prefix] : [];
}
