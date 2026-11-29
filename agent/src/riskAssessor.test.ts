import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRiskAssessment } from "./riskAssessor";

test("accepts a correctly typed risk assessment", () => {
  assert.deepEqual(parseRiskAssessment('{"trust":true,"confidence":0.8,"reasoning":"Stable signal"}'), {
    trust: true,
    confidence: 0.8,
    reasoning: "Stable signal",
  });
});

test("rejects string trust values instead of coercing them to true", () => {
  assert.equal(parseRiskAssessment('{"trust":"false","confidence":1,"reasoning":"bad"}').trust, false);
});

test("rejects non-finite and out-of-range confidence", () => {
  assert.equal(parseRiskAssessment('{"trust":true,"confidence":2,"reasoning":"bad"}').trust, false);
  assert.equal(parseRiskAssessment('{"trust":true,"confidence":null,"reasoning":"bad"}').trust, false);
});

test("rejects malformed JSON and fenced prose", () => {
  assert.equal(parseRiskAssessment("not json").trust, false);
  assert.equal(parseRiskAssessment('```json\n{"trust":true,"confidence":0.8,"reasoning":"ok"}\n```').trust, true);
});
