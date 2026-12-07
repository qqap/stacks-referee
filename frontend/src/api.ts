const BASE =
  typeof window !== 'undefined' && window.location.pathname.startsWith('/archive/research')
    ? '/archive/research'
    : typeof window !== 'undefined' && window.location.pathname.startsWith('/research')
    ? '/research'
    : '';

async function req<T = any>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${url}`, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  if (res.status === 401) {
    throw new Error('Cloudflare Access session expired — reload to sign in.');
  }
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      msg = data.detail || data.error || msg;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json();
}

async function streamSse(
  url: string,
  body: Record<string, any> | undefined,
  onEvent: (ev: any) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`${BASE}${url}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  if (res.status === 401) {
    throw new Error('Cloudflare Access session expired — reload to sign in.');
  }
  if (!res.ok || !res.body) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      msg = data.detail || data.error || msg;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const flushBlock = (block: string) => {
    for (const rawLine of block.split('\n')) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload) continue;
      try {
        onEvent(JSON.parse(payload));
      } catch {
        // ignore partial heartbeat/comment
      }
    }
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      buf += decoder.decode();
      if (buf.trim()) flushBlock(buf.replace(/\r\n/g, '\n'));
      break;
    }
    buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let sepIdx: number;
    while ((sepIdx = buf.indexOf('\n\n')) !== -1) {
      const block = buf.slice(0, sepIdx);
      buf = buf.slice(sepIdx + 2);
      flushBlock(block);
    }
  }
}

export const api = {
  bootstrap: () => req('/api/bootstrap'),

  searchWorks: (params: Record<string, any>) => {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== false) {
        sp.set(k, String(v));
      }
    });
    return req(`/api/works?${sp.toString()}`);
  },
  getWork: (id: number) => req(`/api/works/${id}`),
  resolveCitation: (params: { bib_key?: string; work_id?: number; arxiv_id?: string; doi?: string; title?: string }) => {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
    });
    return req(`/api/works/resolve-citation?${sp.toString()}`);
  },
  withBase: (path: string) => (path.startsWith('http') ? path : `${BASE}${path}`),
  toggleStar: (id: number) => req(`/api/works/${id}/star`, { method: 'POST' }),

  getThinkerProfile: (id: number) => req(`/api/thinkers/${id}/profile`),

  getUniverse: (thinkerId: number, params: Record<string, any> = {}) => {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        sp.set(k, String(v));
      }
    });
    return req(`/api/universe/${thinkerId}?${sp.toString()}`);
  },

  getSharedUniverse: (aId: number, bId: number, params: Record<string, any> = {}) => {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        sp.set(k, String(v));
      }
    });
    return req(`/api/universe/${aId}/shared/${bId}?${sp.toString()}`);
  },

  getLedger: (sourceId: number, targetId?: number | null, targetAuthorName?: string) => {
    const sp = new URLSearchParams();
    if (targetId) sp.set('target_thinker_id', String(targetId));
    if (targetAuthorName) sp.set('target_author_name', targetAuthorName);
    return req(`/api/ledger/${sourceId}?${sp.toString()}`);
  },

  explainEvent: (eventId: number) => req(`/api/events/${eventId}/explain`, { method: 'POST' }),
  streamExplainEvent: (eventId: number, onEvent: (ev: any) => void, signal?: AbortSignal) =>
    streamSse(`/api/events/${eventId}/explain/stream`, undefined, onEvent, signal),

  generateMemo: (body: {
    kind: string;
    source_thinker_id: number;
    target_thinker_id?: number | null;
    title?: string;
    focus_prompt?: string;
  }) => req('/api/memos', { method: 'POST', body: JSON.stringify(body) }),
  streamGenerateMemo: (
    body: {
      kind: string;
      source_thinker_id: number;
      target_thinker_id?: number | null;
      title?: string;
      focus_prompt?: string;
    },
    onEvent: (ev: any) => void,
    signal?: AbortSignal
  ) => streamSse('/api/memos/stream', body, onEvent, signal),

  // Cohorts
  createCohort: (body: any) => req('/api/cohorts', { method: 'POST', body: JSON.stringify(body) }),
  patchCohortMember: (cohortId: number, memberId: number, patch: any) =>
    req(`/api/cohorts/${cohortId}/members/${memberId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  runCohortDossier: (cohortId: number, memberId: number) =>
    req(`/api/cohorts/${cohortId}/members/${memberId}/dossier`, { method: 'POST' }),
  streamCohortDossier: (cohortId: number, memberId: number, onEvent: (ev: any) => void, signal?: AbortSignal) =>
    streamSse(`/api/cohorts/${cohortId}/members/${memberId}/dossier/stream`, undefined, onEvent, signal),

  // Bundles
  listBundles: () => req('/api/bundles'),
  createBundle: (body: { name: string; color?: string; description?: string; work_ids?: number[] }) =>
    req('/api/bundles', { method: 'POST', body: JSON.stringify(body) }),
  addBundleItem: (bundleId: number, workId: number, sectionGroup = '1. Core Papers', note = '') =>
    req(`/api/bundles/${bundleId}/items`, {
      method: 'POST',
      body: JSON.stringify({ work_id: workId, section_group: sectionGroup, note }),
    }),
  removeBundleItem: (bundleId: number, itemId: number) =>
    req(`/api/bundles/${bundleId}/items/${itemId}`, { method: 'DELETE' }),
  exportBundle: (bundleId: number) => req(`/api/bundles/${bundleId}/export`),

  // Referee & Schools of Thought
  getRefereeHub: (thinkerId: number) => req(`/api/referee/thinkers/${thinkerId}`),
  listSchoolsForest: () => req('/api/referee/schools'),
  getSchoolDetail: (schoolId: number, includeSubschools = true) =>
    req(`/api/referee/schools/${schoolId}?include_subschools=${includeSubschools ? 'true' : 'false'}`),
  createSchool: (body: {
    name: string;
    description?: string;
    discipline?: string;
    tradition?: string;
    color?: string;
    parent_id?: number | null;
    thinker_ids?: number[];
  }) => req('/api/referee/schools', { method: 'POST', body: JSON.stringify(body) }),
  updateSchool: (schoolId: number, body: any) =>
    req(`/api/referee/schools/${schoolId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  patchSchoolMember: (schoolId: number, body: { thinker_id: number; action: 'add' | 'remove'; circle?: string }) =>
    req(`/api/referee/schools/${schoolId}/members`, { method: 'POST', body: JSON.stringify(body) }),
  crossAnalysis: (body: any) => req('/api/referee/cross-analysis', { method: 'POST', body: JSON.stringify(body) }),
  liveSchoolCross: (body: { school_ids?: number[]; school_cone_ids?: number[]; entity_ids?: number[] }) =>
    req('/api/referee/cross-schools/live', { method: 'POST', body: JSON.stringify(body) }),
  researchTriage: (body: { research_question: string; work_ids: number[]; bundle_id?: number | null }) =>
    req('/api/referee/triage', { method: 'POST', body: JSON.stringify(body) }),
  verificationAudit: () => req('/api/referee/verification'),
  toggleWatch: (thinkerId: number) => req(`/api/referee/thinkers/${thinkerId}/watch`, { method: 'POST' }),

  // Hypotheses & Claim Re-Reader
  listHypotheses: () => req('/api/hypotheses'),
  createHypothesis: (body: any) => req('/api/hypotheses', { method: 'POST', body: JSON.stringify(body) }),
  updateHypothesis: (id: number, body: any) => req(`/api/hypotheses/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteHypothesis: (id: number) => req(`/api/hypotheses/${id}`, { method: 'DELETE' }),
  stressTestHypothesis: (id: number) => req(`/api/hypotheses/${id}/stress-test`, { method: 'POST' }),
  streamStressTestHypothesis: (id: number, onEvent: (ev: any) => void, signal?: AbortSignal) =>
    streamSse(`/api/hypotheses/${id}/stress-test/stream`, undefined, onEvent, signal),
  verifyClaim: (passage: string, thinkerId?: number | null, workId?: number | null) =>
    req('/api/claims/verify', {
      method: 'POST',
      body: JSON.stringify({ passage, thinker_id: thinkerId ?? null, work_id: workId ?? null }),
    }),
  streamVerifyClaim: (
    body: { passage: string; thinker_id?: number | null; work_id?: number | null },
    onEvent: (ev: any) => void,
    signal?: AbortSignal
  ) => streamSse('/api/claims/verify/stream', body, onEvent, signal),

  // ICLR Oral Studio
  getDraft: (id: number) => req(`/api/iclr/drafts/${id}`),
  updateDraft: (id: number, body: any) => req(`/api/iclr/drafts/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  addClaim: (draftId: number, body: any) => req(`/api/iclr/drafts/${draftId}/claims`, { method: 'POST', body: JSON.stringify(body) }),
  patchClaim: (claimId: number, body: any) => req(`/api/iclr/claims/${claimId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteClaim: (claimId: number) => req(`/api/iclr/claims/${claimId}`, { method: 'DELETE' }),
  runAdversarialReview: (draftId: number) => req(`/api/iclr/drafts/${draftId}/adversarial-review`, { method: 'POST' }),
  patchReview: (reviewId: number, body: any) => req(`/api/iclr/reviews/${reviewId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  exportDraft: (draftId: number) => req(`/api/iclr/drafts/${draftId}/export`),
  getCitationsMap: (draftId: number) => req(`/api/iclr/drafts/${draftId}/citations-map`),
  signoffCitationPerson: (draftId: number, body: { person_key: string; signed_off: boolean; note?: string }) =>
    req(`/api/iclr/drafts/${draftId}/citations-map/signoff`, { method: 'POST', body: JSON.stringify(body) }),

  // Ingestion & Settings
  ingestArxiv: (arxivIdOrUrl: string, downloadPdf = true) =>
    req('/api/ingest/arxiv', {
      method: 'POST',
      body: JSON.stringify({ arxiv_id_or_url: arxivIdOrUrl, download_pdf: downloadPdf }),
    }),
  ingestBibtex: (bibtex: string) => req('/api/ingest/bibtex', { method: 'POST', body: JSON.stringify({ bibtex }) }),
  harvestOpenAlex: (body: { query: string; entity_type: string; thinker_id?: number | null; max_works?: number; harvest_citations?: boolean }) =>
    req('/api/ingest/openalex', { method: 'POST', body: JSON.stringify(body) }),
  ingestPdf: async (file: File, meta: { title?: string; authors?: string; year?: string; venue?: string }) => {
    const fd = new FormData();
    fd.append('file', file);
    if (meta.title) fd.append('title', meta.title);
    if (meta.authors) fd.append('authors', meta.authors);
    if (meta.year) fd.append('year', meta.year);
    if (meta.venue) fd.append('venue', meta.venue);
    const res = await fetch(`${BASE}/api/ingest/pdf`, {
      method: 'POST',
      credentials: 'same-origin',
      body: fd,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `HTTP ${res.status}`);
    }
    return res.json();
  },
  getSettings: () => req('/api/settings'),
  saveSettings: (body: any) => req('/api/settings', { method: 'POST', body: JSON.stringify(body) }),

  // Graph-Grounded ML Research Chatbot (google-antigravity SDK + SQLite + OpenAlex + arXiv)
  getChatHistory: (sessionId = 'default') => req(`/api/chat/history?session_id=${encodeURIComponent(sessionId)}`),
  sendChat: (
    message: string,
    mode = 'auto',
    includeLiveScholar = true,
    sessionId = 'default',
    model = 'gemini-4-neon',
    thinkingLevel = 'high'
  ) =>
    req('/api/chat', {
      method: 'POST',
      body: JSON.stringify({
        message,
        mode,
        model,
        thinking_level: thinkingLevel,
        include_live_scholar: includeLiveScholar,
        session_id: sessionId,
      }),
    }),
  clearChatHistory: (sessionId = 'default') =>
    req(`/api/chat/history?session_id=${encodeURIComponent(sessionId)}`, { method: 'DELETE' }),
  streamChat: (
    params: {
      message: string;
      mode?: string;
      model?: string;
      thinking_level?: string;
      include_live_scholar?: boolean;
      session_id?: string;
    },
    onEvent: (ev: any) => void,
    signal?: AbortSignal
  ) =>
    streamSse(
      '/api/chat/stream',
      {
        message: params.message,
        mode: params.mode ?? 'auto',
        model: params.model ?? 'gemini-4-neon',
        thinking_level: params.thinking_level ?? 'high',
        include_live_scholar: params.include_live_scholar ?? true,
        session_id: params.session_id ?? 'default',
      },
      onEvent,
      signal
    ),
  saveLivePaper: (paper: any) => req('/api/ingest/live-paper', { method: 'POST', body: JSON.stringify(paper) }),
};
