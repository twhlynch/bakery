import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { parseDiffLines, wrapDiff } from "./diff-lines.js";

// These rendering fixtures use basic red/green SGR backgrounds.
function cellBackgrounds(line: string) {
	let background = "";
	const cells: string[] = [];
	for (const match of line.matchAll(/\x1b\[([\d;]*)m|([^\x1b]+)/g)) {
		if (match[2] !== undefined) {
			for (const character of match[2]) {
				for (let column = 0; column < visibleWidth(character); column++) cells.push(background);
			}
		} else {
			for (const code of (match[1] || "0").split(";").map(Number)) {
				if (code === 0 || code === 49) background = "";
				else if (code >= 40 && code <= 47) background = String(code);
			}
		}
	}
	return cells;
}

function render(output: string, width = 10, padding = 0) {
	const rows = wrapDiff(parseDiffLines(output), width, padding);
	assert(rows.every((row) => visibleWidth(row) === width));
	assert(rows.every((row) => !/\x1b\[[0-2]?K/.test(row)));
	return rows.map(cellBackgrounds);
}

test("fill metadata captures the background at erase-to-EOL, before resets", () => {
	const lines = parseDiffLines("\x1b[41mred\x1b[K\x1b[0m\nplain\x1b[0K\nno fill");
	assert.deepEqual(
		lines.map((line) => line.fill),
		["\x1b[41m", "", undefined],
	);
	assert(lines.every((line) => !line.text.includes("K")));
});

test("fill metadata understands background resets, indexed colors and truecolor", () => {
	const cases = [
		["\x1b[41m\x1b[49m", ""],
		["\x1b[41m\x1b[m", ""],
		["\x1b[1;104m", "\x1b[104m"],
		["\x1b[48;5;123m", "\x1b[48;5;123m"],
		["\x1b[48;2;41;42;43m", "\x1b[48;2;41;42;43m"],
		["\x1b[38;2;41;42;43m", ""],
		["\x1b[38;5;41m", ""],
	];
	for (const [style, expected] of cases) {
		assert.equal(parseDiffLines(`${style}text\x1b[K`)[0].fill, expected);
	}
});

test("lines without a fill instruction do not extend their backgrounds", () => {
	assert.deepEqual(render("\x1b[41mhi\x1b[0m")[0], ["41", "41", ...Array(8).fill("")]);
	assert.deepEqual(render("\x1b[41mhi")[0], ["41", "41", ...Array(8).fill("")]);
});

test("filled lines extend across every wrapped visual row", () => {
	const rows = render("\x1b[41maaa bbb ccc ddd eee\x1b[0m\x1b[41m\x1b[K\x1b[0m");
	assert.equal(rows.length, 3);
	assert(rows.every((row) => row.every((background) => background === "41")));
});

test("intermediate wrapped rows use their last cell, not the logical line's fill color", () => {
	const rows = render("\x1b[41maaa bbb\x1b[42m ccc\x1b[K\x1b[0m");
	assert.equal(rows.length, 2);
	assert.deepEqual(rows[0], Array(10).fill("41"));
	assert.deepEqual(rows[1], Array(10).fill("42"));
});

test("the final row uses explicit fill metadata even when its last text has another background", () => {
	const rows = render("\x1b[41maaa bbb ccc\x1b[0m\x1b[42m\x1b[K\x1b[0m");
	assert.deepEqual(rows[0], Array(10).fill("41"));
	assert.deepEqual(rows[1], [...Array(3).fill("41"), ...Array(7).fill("42")]);
});

test("blank fills, wide characters and gutters respect the component width", () => {
	assert.deepEqual(render("\x1b[41m\x1b[K\x1b[0m")[0], Array(10).fill("41"));
	assert.deepEqual(render("\x1b[41m日本\x1b[K\x1b[0m", 10, 1)[0], ["", ...Array(8).fill("41"), ""]);
	for (const width of [1, 2, 3, 30]) render("\x1b[41maaa bbb ccc\x1b[K\x1b[0m", width, 2);
});
