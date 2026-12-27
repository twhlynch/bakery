import assert from "node:assert/strict";
import { test } from "node:test";
import { formatTokens } from "./format-tokens.js";

test("formats token counts like Pi's footer", () => {
	assert.equal(formatTokens(0), "0");
	assert.equal(formatTokens(999), "999");
	assert.equal(formatTokens(1_000), "1.0k");
	assert.equal(formatTokens(9_999), "10.0k");
	assert.equal(formatTokens(10_000), "10k");
	assert.equal(formatTokens(47_000), "47k");
	assert.equal(formatTokens(999_999), "1000k");
	assert.equal(formatTokens(1_000_000), "1.0M");
	assert.equal(formatTokens(1_500_000), "1.5M");
});
