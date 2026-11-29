import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRiskAssessment } from "./riskAssessor";

test("accepts a correctly typed risk assessment", () => {
  assert.deepEqual(parseRiskAssessment('{"recommendation":"GOOD_TRADE","confidence":0.8,"riskScore":18,"reasoning":"Stable signal"}'), {
    recommendation: "GOOD_TRADE",
    confidence: 0.8,
    riskScore: 18,
    reasoning: "Stable signal",
  });
});

test("rejects invalid recommendations instead of coercing them", () => {
  assert.equal(parseRiskAssessment('{"recommendation":"true","confidence":1,"riskScore":0,"reasoning":"bad"}').recommendation, "BAD_TRADE");
});

test("rejects invalid confidence and risk scores", () => {
  assert.equal(parseRiskAssessment('{"recommendation":"GOOD_TRADE","confidence":2,"riskScore":0,"reasoning":"bad"}').recommendation, "BAD_TRADE");
  assert.equal(parseRiskAssessment('{"recommendation":"GOOD_TRADE","confidence":0.8,"riskScore":101,"reasoning":"bad"}').riskScore, 100);
  assert.equal(parseRiskAssessment('{"recommendation":"GOOD_TRADE","confidence":0.8,"riskScore":null,"reasoning":"bad"}').recommendation, "BAD_TRADE");
});

test("rejects malformed JSON and fenced prose", () => {
  assert.equal(parseRiskAssessment("not json").recommendation, "BAD_TRADE");
  assert.equal(parseRiskAssessment('```json\n{"recommendation":"GOOD_TRADE","confidence":0.8,"riskScore":20,"reasoning":"ok"}\n```').recommendation, "GOOD_TRADE");
});

test("rejects missing or excessively long reasoning", () => {
  assert.equal(parseRiskAssessment('{"recommendation":"GOOD_TRADE","confidence":0.8,"riskScore":20,"reasoning":" "}').recommendation, "BAD_TRADE");
  const longReasoning = "x".repeat(501);
  assert.equal(parseRiskAssessment(JSON.stringify({ recommendation: "GOOD_TRADE", confidence: 0.8, riskScore: 20, reasoning: longReasoning })).recommendation, "BAD_TRADE");
});
