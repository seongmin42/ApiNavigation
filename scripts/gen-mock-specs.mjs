// 목업 앱의 가상 서비스 5개(주문·정산·인사·자산·전자결재)를 OpenAPI 3 명세로 만든다.
// 별도 서버 없이 백엔드가 정적 파일로 내보낸다: http://localhost:8080/mock-specs/<서비스 ID>.json
// 원본: frontend/src/mocks/data/catalog.json, operations.json (모두 가상). 업무 영역(domainTags)을 OpenAPI tag 로 쓴다.
// 힌트(x-routing-hint)는 넣지 않는다 — 힌트의 원본은 ApiNavigation(등록 후 힌트 생성·승인). 사용: node scripts/gen-mock-specs.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(readFileSync(join(root, 'frontend/src/mocks/data/catalog.json'), 'utf8'));
const ops = JSON.parse(readFileSync(join(root, 'frontend/src/mocks/data/operations.json'), 'utf8'));
const out = join(root, 'backend/src/main/resources/static/mock-specs');
mkdirSync(out, { recursive: true });

const schemaOf = (t) => (t === 'integer' || t === 'number' || t === 'boolean' || t === 'array' ? { type: t } : t === 'object' ? { type: 'object' } : { type: 'string' });
for (const s of catalog.services) {
  const tags = s.domainTags.length ? s.domainTags : s.tags;
  const tagOf = new Map(tags.flatMap((t) => t.operationIds.map((id) => [id, t.name])));
  const paths = {};
  for (const o of catalog.operations.filter((x) => x.serviceId === s.id)) {
    const d = ops[o.id] ?? o;
    const params = (d.parameters ?? []).filter((p) => p.in !== 'body')
      .map((p) => ({ name: p.name, in: p.in, required: p.in === 'path' ? true : !!p.required, description: p.description || undefined, schema: schemaOf(p.type) }));
    const body = (d.parameters ?? []).find((p) => p.in === 'body');
    const op = {
      tags: [tagOf.get(o.id) ?? '기타'], operationId: o.operationId, summary: o.summary,
      ...(d.description ? { description: d.description } : {}),
      ...(params.length ? { parameters: params } : {}),
      ...(body ? { requestBody: { required: !!body.required, description: body.description || undefined, content: { 'application/json': { schema: { type: 'object' } } } } } : {}),
      responses: { 200: { description: 'OK' } },
    };
    (paths[o.path] ??= {})[o.method.toLowerCase()] = op;
  }
  const spec = {
    openapi: '3.0.1',
    info: { title: `${s.displayName} 서비스 (가상)`, version: s.spec?.version ?? '1.0.0', description: 'ApiNavigation 목업 데이터로 만든 가상 명세. 실제 서비스가 아니다.' },
    servers: [{ url: s.baseUrl }],
    tags: tags.map((t) => ({ name: t.name, description: t.description })),
    paths,
  };
  writeFileSync(join(out, `${s.id}.json`), JSON.stringify(spec, null, 2) + '\n');
  console.log(`${s.id}.json  API ${Object.values(paths).reduce((a, p) => a + Object.keys(p).length, 0)}개  업무 영역 ${tags.length}개`);
}
