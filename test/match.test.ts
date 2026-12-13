import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findRule, keywordMatches, normalize } from "../src/match";
import { EXAMPLE_RULE } from "../src/rules";
import type { Rule } from "../src/types";

describe("normalize", () => {
  it("toglie maiuscole, accenti, emoji, punteggiatura e @menzioni", () => {
    expect(normalize("Voglio la GUÌDA!! 🔥🔥 @amico.mio grazie")).toEqual(["voglio", "la", "guida", "grazie"]);
  });
});

describe("keywordMatches", () => {
  it("exact: tutto il commento deve essere la keyword", () => {
    expect(keywordMatches("GUIDE", "guide", "exact")).toBe(true);
    expect(keywordMatches("  guide!!! 🙏", "GUIDE", "exact")).toBe(true);
    expect(keywordMatches("la guide", "guide", "exact")).toBe(false);
  });

  it("contains: parola o frase intera, non pezzi di parola", () => {
    expect(keywordMatches("mi mandi la guide?", "GUIDE", "contains")).toBe(true);
    expect(keywordMatches("guidelines please", "GUIDE", "contains")).toBe(false);
    expect(keywordMatches("voglio ai seo adesso", "AI SEO", "contains")).toBe(true);
    expect(keywordMatches("air", "ai", "contains")).toBe(false);
  });

  it('"AI SEO" trova anche "aiseo" e viceversa', () => {
    expect(keywordMatches("aiseo", "AI SEO", "contains")).toBe(true);
    expect(keywordMatches("AISEO", "AI SEO", "exact")).toBe(true);
    expect(keywordMatches("ai seo", "aiseo", "contains")).toBe(true);
  });

  it("ignora accenti e menzioni", () => {
    expect(keywordMatches("@amica perché no, CAFFÈ", "caffe", "contains")).toBe(true);
    expect(keywordMatches("@guide ciao", "guide", "contains")).toBe(false);
  });
});

describe("findRule", () => {
  const rule = (over: Partial<Rule>): Rule => ({ ...EXAMPLE_RULE, id: 1, position: 1, ...over });

  it("rispetta canale, post scelti e regole spente", () => {
    const onlyDm = rule({ id: 1, comments: false });
    const onePost = rule({ id: 2, posts: ["POST-A"] });
    const off = rule({ id: 3, enabled: false });
    expect(findRule([onlyDm], "GUIDE", "comment")).toBeNull();
    expect(findRule([onlyDm], "GUIDE", "dm")?.rule.id).toBe(1);
    expect(findRule([onePost], "GUIDE", "comment", "POST-B")).toBeNull();
    expect(findRule([onePost], "GUIDE", "comment", "POST-A")?.rule.id).toBe(2);
    expect(findRule([off], "GUIDE", "comment")).toBeNull();
  });
});

describe("regola di esempio", () => {
  it("rules.example.json è uguale alla regola creata al primo avvio", () => {
    expect(JSON.parse(readFileSync("rules.example.json", "utf8"))).toEqual([EXAMPLE_RULE]);
  });
});
