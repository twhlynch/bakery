import assert from "node:assert/strict";
import { test } from "node:test";
import { readIgnoredInputs } from "../settings.js";

test("ignore settings default to an empty set and tolerate malformed values", () => {
	for (const settings of [null, {}, { inputHistory: null }, { inputHistory: { ignore: "/reload" } }]) {
		assert.deepEqual([...readIgnoredInputs(settings)], []);
	}
});

test("ignore settings trim strings, discard invalid entries, and match exact case", () => {
	const ignored = readIgnoredInputs({ inputHistory: { ignore: [" /reload ", "/reload", "/model", "", 42, null] } });
	assert.deepEqual([...ignored], ["/reload", "/model"]);
	assert.equal(ignored.has("/Reload"), false);
	assert.equal(ignored.has("/reload extra"), false);
	assert.equal(ignored.has("/reload-other"), false);
});
