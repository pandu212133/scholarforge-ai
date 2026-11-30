import { safeFetchExternal } from '../security/guard.js';

export interface SearchResultItem {
  title: string;
  url: string;
  snippet: string;
  provider: string;
  publisher?: string;
  publishedAt?: string;
  authority: 'official' | 'academic' | 'encyclopedic' | 'web';
}

export interface SearchOptions {
  provider?: string;
  limit?: number;
  apiKey?: string;
  cx?: string;
  searxngUrl?: string;
}

export const BUILTIN_PUBLIC_PROVIDERS = [
  { id: 'wikipedia', name: 'Wikipedia / MediaWiki API', requiresKey: false },
  { id: 'openalex', name: 'OpenAlex Scholarly Works', requiresKey: false },
  { id: 'crossref', name: 'Crossref Metadata API', requiresKey: false },
  { id: 'arxiv', name: 'arXiv Preprints API', requiresKey: false },
  { id: 'europepmc', name: 'Europe PMC Life Sciences', requiresKey: false },
  { id: 'worldbank', name: 'World Bank Open Data', requiresKey: false },
  { id: 'india_official', name: 'India Official Sources (PIB / RBI / PRS)', requiresKey: false },
];

export const OPTIONAL_KEYED_PROVIDERS = [
  { id: 'brave', name: 'Brave Search API', requiresKey: true },
  { id: 'tavily', name: 'Tavily Search API', requiresKey: true },
  { id: 'exa', name: 'Exa Search API', requiresKey: true },
  { id: 'serper', name: 'Serper.dev Google API', requiresKey: true },
  { id: 'google_cse', name: 'Google Programmable Search', requiresKey: true },
  { id: 'searxng', name: 'User SearXNG Instance', requiresKey: false },
];

function stripTags(raw: string): string {
  return String(raw || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export async function searchWikipedia(query: string, limit = 5): Promise<SearchResultItem[]> {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${limit}&format=json`;
  const res = await safeFetchExternal(url);
  if (!res.ok) return [];
  const data = (await res.json()) as { query?: { search?: Array<{ title: string; snippet: string; timestamp?: string }> } };
  return (data.query?.search || []).map((row) => ({
    title: row.title,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(row.title.replace(/ /g, '_'))}`,
    snippet: stripTags(row.snippet),
    provider: 'wikipedia',
    publisher: 'Wikipedia',
    publishedAt: row.timestamp,
    authority: 'encyclopedic',
  }));
}

export async function searchOpenAlex(query: string, limit = 5): Promise<SearchResultItem[]> {
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${limit}&select=id,doi,title,publication_year,primary_location`;
  const res = await safeFetchExternal(url);
  if (!res.ok) return [];
  const data = (await res.json()) as {
    results?: Array<{
      id: string;
      doi?: string;
      title?: string;
      publication_year?: number;
      primary_location?: { source?: { display_name?: string } };
    }>;
  };
  return (data.results || [])
    .filter((w) => w.title)
    .map((w) => ({
      title: String(w.title),
      url: w.doi || w.id,
      snippet: `Academic work (${w.publication_year || 'n.d.'}) — ${w.primary_location?.source?.display_name || 'OpenAlex'}`,
      provider: 'openalex',
      publisher: w.primary_location?.source?.display_name || 'OpenAlex',
      publishedAt: w.publication_year ? String(w.publication_year) : undefined,
      authority: 'academic',
    }));
}

export async function searchCrossref(query: string, limit = 4): Promise<SearchResultItem[]> {
  const url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=${limit}&select=DOI,title,publisher,published`;
  const res = await safeFetchExternal(url);
  if (!res.ok) return [];
  const data = (await res.json()) as {
    message?: { items?: Array<{ DOI: string; title?: string[]; publisher?: string }> };
  };
  return (data.message?.items || [])
    .filter((i) => i.title?.[0])
    .map((i) => ({
      title: i.title![0],
      url: `https://doi.org/${i.DOI}`,
      snippet: `Peer-reviewed DOI record published by ${i.publisher || 'Crossref'}.`,
      provider: 'crossref',
      publisher: i.publisher || 'Crossref',
      authority: 'academic',
    }));
}

export async function searchEuropePmc(query: string, limit = 4): Promise<SearchResultItem[]> {
  const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(query)}&format=json&pageSize=${limit}`;
  const res = await safeFetchExternal(url);
  if (!res.ok) return [];
  const data = (await res.json()) as {
    resultList?: { result?: Array<{ id: string; source: string; title?: string; journalTitle?: string; pubYear?: string }> };
  };
  return (data.resultList?.result || [])
    .filter((r) => r.title)
    .map((r) => ({
      title: stripTags(r.title!),
      url: `https://europepmc.org/article/${r.source}/${r.id}`,
      snippet: `${r.journalTitle || 'Europe PMC'} (${r.pubYear || 'n.d.'})`,
      provider: 'europepmc',
      publisher: r.journalTitle || 'Europe PMC',
      publishedAt: r.pubYear,
      authority: 'academic',
    }));
}

export async function searchArxiv(query: string, limit = 4): Promise<SearchResultItem[]> {
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=${limit}`;
  const res = await safeFetchExternal(url);
  if (!res.ok) return [];
  const xml = await res.text();
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)];
  return entries.slice(0, limit).map((m) => {
    const block = m[1];
    const title = stripTags((block.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || 'arXiv Preprint');
    const link = ((block.match(/<id[^>]*>([\s\S]*?)<\/id>/i) || [])[1] || '').trim().replace(/^http:/, 'https:');
    const summary = stripTags((block.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i) || [])[1] || '').slice(0, 220);
    const published = ((block.match(/<published[^>]*>([\s\S]*?)<\/published>/i) || [])[1] || '').trim();
    return {
      title,
      url: link,
      snippet: summary,
      provider: 'arxiv',
      publisher: 'arXiv',
      publishedAt: published,
      authority: 'academic',
    };
  });
}

export async function searchIndiaOfficial(query: string, limit = 6): Promise<SearchResultItem[]> {
  const siteQuery = `${query} (site:pib.gov.in OR site:rbi.org.in OR site:prsindia.org OR site:niti.gov.in OR site:sci.gov.in OR site:ap.gov.in)`;
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(siteQuery)}&hl=en-IN&gl=IN&ceid=IN:en`;
  const res = await safeFetchExternal(url);
  if (!res.ok) return [];
  const xml = await res.text();
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)];
  return items.slice(0, limit).map((m) => {
    const block = m[1];
    const title = stripTags((block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const link = stripTags((block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '');
    const pubDate = stripTags((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
    const source = stripTags((block.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1] || 'Official Indian Portal');
    return {
      title,
      url: link,
      snippet: `Official/institutional update (${source})`,
      provider: 'india_official',
      publisher: source,
      publishedAt: pubDate,
      authority: 'official',
    };
  });
}

export async function runExternalSearch(query: string, opts: SearchOptions = {}): Promise<{
  results: SearchResultItem[];
  providersQueried: string[];
  mode: 'public_only' | 'custom_provider';
}> {
  const limit = Math.max(1, Math.min(10, opts.limit || 5));
  const provider = (opts.provider || 'public_multi').toLowerCase();

  if (provider === 'brave' && opts.apiKey) {
    const res = await safeFetchExternal(
      `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`,
      { headers: { 'X-Subscription-Token': opts.apiKey } },
    );
    if (!res.ok) throw new Error(`Brave Search HTTP ${res.status}`);
    const data = (await res.json()) as { web?: { results?: Array<{ title: string; url: string; description?: string }> } };
    return {
      mode: 'custom_provider',
      providersQueried: ['brave'],
      results: (data.web?.results || []).map((r) => ({
        title: r.title,
        url: r.url,
        snippet: r.description || '',
        provider: 'brave',
        authority: 'web',
      })),
    };
  }

  if (provider === 'tavily' && opts.apiKey) {
    const res = await safeFetchExternal('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: opts.apiKey, query, max_results: limit }),
    });
    if (!res.ok) throw new Error(`Tavily Search HTTP ${res.status}`);
    const data = (await res.json()) as { results?: Array<{ title: string; url: string; content?: string }> };
    return {
      mode: 'custom_provider',
      providersQueried: ['tavily'],
      results: (data.results || []).map((r) => ({
        title: r.title,
        url: r.url,
        snippet: r.content || '',
        provider: 'tavily',
        authority: 'web',
      })),
    };
  }

  if (provider === 'searxng' && opts.searxngUrl) {
    const base = opts.searxngUrl.replace(/\/$/, '');
    const res = await safeFetchExternal(`${base}/search?q=${encodeURIComponent(query)}&format=json`);
    if (!res.ok) throw new Error(`SearXNG HTTP ${res.status}`);
    const data = (await res.json()) as { results?: Array<{ title: string; url: string; content?: string }> };
    return {
      mode: 'custom_provider',
      providersQueried: ['searxng'],
      results: (data.results || []).slice(0, limit).map((r) => ({
        title: r.title,
        url: r.url,
        snippet: r.content || '',
        provider: 'searxng',
        authority: 'web',
      })),
    };
  }

  const tasks: Array<Promise<SearchResultItem[]>> = [];
  const queried: string[] = [];

  if (provider === 'wikipedia' || provider === 'public_multi') {
    queried.push('wikipedia');
    tasks.push(searchWikipedia(query, Math.min(4, limit)).catch(() => []));
  }
  if (provider === 'openalex' || provider === 'public_multi') {
    queried.push('openalex');
    tasks.push(searchOpenAlex(query, Math.min(4, limit)).catch(() => []));
  }
  if (provider === 'crossref') {
    queried.push('crossref');
    tasks.push(searchCrossref(query, limit).catch(() => []));
  }
  if (provider === 'arxiv') {
    queried.push('arxiv');
    tasks.push(searchArxiv(query, limit).catch(() => []));
  }
  if (provider === 'europepmc') {
    queried.push('europepmc');
    tasks.push(searchEuropePmc(query, limit).catch(() => []));
  }
  if (provider === 'india_official' || provider === 'public_multi') {
    queried.push('india_official');
    tasks.push(searchIndiaOfficial(query, Math.min(5, limit)).catch(() => []));
  }

  const batches = await Promise.all(tasks);
  const dedup = new Map<string, SearchResultItem>();
  for (const list of batches) {
    for (const item of list) {
      if (item.url && !dedup.has(item.url)) dedup.set(item.url, item);
    }
  }

  return {
    mode: 'public_only',
    providersQueried: queried,
    results: [...dedup.values()].slice(0, limit * 2),
  };
}
