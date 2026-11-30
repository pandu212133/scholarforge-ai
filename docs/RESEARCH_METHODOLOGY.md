# Research Methodology & Verification — ScholarForge AI

## Multi-Agent Pipeline (Agents 1–12)
1. **Document Analyst**: Extracts page hierarchy, tables, footnotes, equations, and quality metrics.
2. **Research Planner**: Generates topic-specific queries scaled by Research Level (L1–L5).
3. **Search Specialist & Content Retrieval**: Queries real external APIs (Wikipedia, OpenAlex, Crossref, arXiv, Europe PMC, India Official Sources, or optional Brave/Tavily/SearXNG) and fetches accessible HTTPS pages through SSRF-guarded Worker routes.
4. **Subject Expert, Fact Checker & Critical Analyst**: Cross-examines PDF claims against retrieved excerpts without fabricating URLs.
5. **Citation Auditor & Quality Controller**: Filters out any URL not present in retrieved results and classifies each claim as `supported`, `partially_supported`, `contradicted`, `outdated`, `unverified`, `insufficient_evidence`, `disputed`, or `opinion_interpretation`.
6. **Educational & UPSC/APPSC Specialists**: Maps concepts to Prelims/GS1–GS4/APPSC and generates non-PYQ practice items + FSRS flashcards.
