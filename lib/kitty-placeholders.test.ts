import assert from "node:assert/strict";
import { test } from "node:test";
import { sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
import {
	MAX_IMAGE_CELLS,
	OUTPUT_TOKEN,
	PLACEHOLDER,
	foregroundAfter,
	kittyControls,
	kittyImageSize,
	placeholderImageId,
	placeholderRows,
	virtualImageUpload,
	wrapKitty,
} from "./kitty-placeholders.js";

const cells = (line: string) => line.match(/\u{10eeee}\p{M}{3}/gu) ?? [];
const unwrap = (packet: string) => packet.slice("\x1bPtmux;".length, -2).replaceAll("\x1b\x1b", "\x1b");

function imageIds(line: string) {
	let foreground: number | undefined;
	const ids: Array<number | undefined> = [];
	for (const token of line.match(OUTPUT_TOKEN) ?? []) {
		if (token.startsWith("\x1b[")) foreground = foregroundAfter(token, foreground);
		else if (token.startsWith(PLACEHOLDER)) ids.push(placeholderImageId(token, foreground));
	}
	return ids;
}

test("placeholder coordinates match the Kitty protocol's canonical 2x2 example", () => {
	const rows = placeholderRows(0x0200002a, 2, 2);
	assert.equal(MAX_IMAGE_CELLS, 256);
	assert.deepEqual(cells(rows[0]), [PLACEHOLDER + "\u0305\u0305\u030e", PLACEHOLDER + "\u0305\u030d\u030e"]);
	assert.deepEqual(cells(rows[1]), [PLACEHOLDER + "\u030d\u0305\u030e", PLACEHOLDER + "\u030d\u030d\u030e"]);
	assert.ok(rows.every((row) => row.startsWith("\x1b[38;2;0;0;42m") && row.endsWith("\x1b[39m")));
});

test("image IDs round-trip every high byte and preserve the full unsigned 32-bit range", () => {
	for (let high = 0; high < 256; high++) {
		const id = high * 0x1000000 + 0x345678;
		const rows = placeholderRows(id, 3, 2);
		for (const row of rows) assert.deepEqual(imageIds(row), [id, id, id]);
	}
	for (const id of [1, 42, 0xffffff, 0x1000000, 0x7fffffff, 0xffffffff]) {
		assert.deepEqual(imageIds(placeholderRows(id, 1, 1)[0]), [id]);
	}
});

test("explicit cell coordinates and IDs survive column clipping", () => {
	const rows = placeholderRows(0x12345678, 5, 3);
	for (const row of rows) assert.equal(visibleWidth(row), 5);
	const clipped = sliceByColumn(rows[2], 2, 2);
	assert.equal(visibleWidth(clipped), 2);
	assert.deepEqual(cells(clipped), cells(rows[2]).slice(2, 4));
	assert.deepEqual(imageIds(clipped), [0x12345678, 0x12345678]);
});

test("coordinate limits reject invalid dimensions and allow the last table entries", () => {
	for (const value of [0, -1, 1.5, NaN, Infinity, MAX_IMAGE_CELLS + 1]) {
		assert.throws(() => placeholderRows(42, value, 1), /dimensions/);
		assert.throws(() => placeholderRows(42, 1, value), /dimensions/);
	}
	assert.equal(visibleWidth(placeholderRows(42, MAX_IMAGE_CELLS, 1)[0]), MAX_IMAGE_CELLS);
	const tall = placeholderRows(42, 1, MAX_IMAGE_CELLS);
	assert.equal(tall.length, MAX_IMAGE_CELLS);
	assert.deepEqual(imageIds(tall.at(-1)!), [42]);
});

test("invalid or incomplete placeholder IDs are ignored", () => {
	const valid = cells(placeholderRows(42, 1, 1)[0])[0];
	assert.ok(valid);
	assert.equal(placeholderImageId(valid, undefined), undefined);
	assert.equal(placeholderImageId(PLACEHOLDER, 42), undefined);
	assert.equal(placeholderImageId(PLACEHOLDER + "\u0305\u0305x", 42), undefined);
});

test("parses upload and deletion controls, with or without a payload separator", () => {
	const upload = "\x1b_Ga=T,f=100,q=2,c=12,r=4,i=42;QUJD\x1b\\";
	assert.deepEqual(kittyControls(upload), { a: "T", f: "100", q: "2", c: "12", r: "4", i: "42" });
	assert.deepEqual(kittyControls("\x1b_Ga=d,d=I,i=42,q=2\x1b\\"), { a: "d", d: "I", i: "42", q: "2" });
	assert.deepEqual(kittyControls("ordinary text"), {});
	assert.deepEqual(kittyImageSize(upload), { columns: 12, rows: 4 });
	for (const fields of ["", "c=1", "c=0,r=1", "c=1,r=1.5", "c=257,r=1", "c=1,r=NaN"]) {
		assert.equal(kittyImageSize(`\x1b_Ga=T,${fields};QUJD\x1b\\`), undefined);
	}
});

test("tmux wrapping doubles ESC bytes and tokenization does not split an existing packet", () => {
	const source = "\x1b_Ga=T,f=100,q=2;QUJD\x1b\\";
	const wrapped = wrapKitty(source);
	assert.equal(wrapped, "\x1bPtmux;\x1b\x1b_Ga=T,f=100,q=2;QUJD\x1b\x1b\\\x1b\\");
	assert.equal(unwrap(wrapped), source);
	assert.deepEqual(wrapped.match(OUTPUT_TOKEN), [wrapped]);
	assert.deepEqual((wrapped + source).match(OUTPUT_TOKEN), [wrapped, source]);
});

test("virtual uploads preserve chunking, payloads, IDs, dimensions, and quiet mode", () => {
	const first = "\x1b_Ga=T,f=100,q=2,c=12,r=4,i=42,m=1;QUJD\x1b\\";
	const last = "\x1b_Gm=0;REVG\x1b\\";
	const output = virtualImageUpload(first + last);
	const packets = output.match(OUTPUT_TOKEN)!;
	assert.equal(packets.length, 2);
	assert.equal(unwrap(packets[0]), first.replace("\x1b_G", "\x1b_GU=1,p=1,"));
	assert.equal(unwrap(packets[1]), last);
	assert.deepEqual(kittyControls(unwrap(packets[0])), {
		U: "1",
		p: "1",
		a: "T",
		f: "100",
		q: "2",
		c: "12",
		r: "4",
		i: "42",
		m: "1",
	});
});

test("virtual uploads can retain native Kitty packets for forwarding terminals", () => {
	const first = "\x1b_Ga=T,f=100,q=2,c=12,r=4,i=42,m=1;QUJD\x1b\\";
	const last = "\x1b_Gm=0;REVG\x1b\\";
	const output = virtualImageUpload(first + last, (sequence) => sequence);

	assert.equal(output, first.replace("\x1b_G", "\x1b_GU=1,p=1,") + last);
	assert.equal(output.includes("\x1bPtmux;"), false);
});

test("foreground parsing accepts semicolon and colon RGB forms", () => {
	for (const sgr of ["\x1b[38;2;18;52;86m", "\x1b[38:2:18:52:86m", "\x1b[38:2::18:52:86m", "\x1b[38:2:0:18:52:86m"])
		assert.equal(foregroundAfter(sgr, undefined), 0x123456);
});

test("background and underline color channels are not mistaken for SGR commands", () => {
	assert.equal(foregroundAfter("\x1b[38;2;18;52;86;48;2;0;31;39;58;2;90;0;39m", undefined), 0x123456);
	assert.equal(foregroundAfter("\x1b[48;5;31;58;5;90;1;4m", 0x123456), 0x123456);
	assert.equal(foregroundAfter("\x1b[49;59m", 0x123456), 0x123456);
});

test("foreground resets, palette colors, and indexed foregrounds clear RGB image IDs", () => {
	for (const sgr of ["\x1b[m", "\x1b[0m", "\x1b[39m", "\x1b[31m", "\x1b[90m", "\x1b[38;5;42m"]) {
		assert.equal(foregroundAfter(sgr, 0x123456), undefined);
	}
});
