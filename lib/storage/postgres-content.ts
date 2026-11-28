import { randomUUID } from 'node:crypto';
import type { Pool,PoolClient,QueryResultRow } from 'pg';
import { ContentError,contentKinds,contentStatuses,contentText,contentVersion,validateContent,type ContentAudit,type ContentDetail,type ContentDocument,type ContentFilter,type ContentKind,type ContentPage,type ContentSummary } from '../content/types.ts';
import { withPostgresTransaction } from './postgres.ts';
import { postgresBounds,postgresIso,postgresNumber,postgresUuid } from './postgres-values.ts';

function identity(value: string) { if (!postgresUuid.test(value)) throw new ContentError('Không tìm thấy nội dung.',404); return value; }
function dto(row: QueryResultRow): ContentDocument {
  return { id: String(row.id),slug: String(row.slug),kind: row.kind,title: String(row.title),summary: String(row.summary),body: String(row.body),status: row.status,target: row.target,linkLabel: String(row.link_label),position: postgresNumber(row.position),version: postgresNumber(row.version),createdAt: postgresIso(row.created_at),updatedAt: postgresIso(row.updated_at),publishedAt: row.published_at ? postgresIso(row.published_at) : null };
}
function summary(row: QueryResultRow): ContentSummary { const { body: _body,...rest } = dto(row); return rest; }
const conflict = () => new ContentError('Nội dung đã được thay đổi. Vui lòng tải lại trước khi lưu.',409);
const summaryColumns = 'id,slug,kind,title,summary,status,target,link_label,position,version,created_at,updated_at,published_at';
export function createPostgresContentStore(pool: Pool, namespace: 'content' | 'knowledge' = 'content') {
  // Keep knowledge sources private in the existing versioned PostgreSQL store.
  // Normal CMS reads/writes cannot cross this reserved namespace.
  const namespaceClause = "deleted_at IS NULL AND " + (namespace === 'knowledge' ? "slug LIKE 'knowledge-%'" : "slug NOT LIKE 'knowledge-%'");
  async function authorize(client: PoolClient,actor: string) {
    await client.query('SELECT pg_catalog.pg_advisory_xact_lock_shared($1,pg_catalog.hashtext(pg_catalog.current_schema()::text || $2::text))',[1_414_021_717,':staff-configuration']);
    if (actor === 'bootstrap') return;
    if (!postgresUuid.test(actor) || !(await client.query("SELECT s.id FROM staff_users s JOIN staff_roles r ON r.id=s.role_id WHERE s.id=$1 AND s.status='active' AND r.status='active' AND r.permissions @> $2::jsonb",[actor,JSON.stringify(['content.write'])])).rowCount) throw new ContentError('Không có quyền cập nhật nội dung.',403);
  }
  async function read(client: Pool | PoolClient,id: string,lock = false) {
    const row = (await client.query('SELECT * FROM content_documents WHERE id=$1 AND ' + namespaceClause + (lock ? ' FOR UPDATE' : ''),[identity(id)])).rows[0];
    if (!row) throw new ContentError('Không tìm thấy nội dung.',404); return dto(row);
  }
  async function detail(client: Pool | PoolClient,id: string): Promise<ContentDetail> {
    const document = await read(client,id);
    const audit: ContentAudit[] = (await client.query('SELECT id,document_id,actor,action,version,created_at FROM content_audit WHERE document_id=$1 ORDER BY sequence DESC LIMIT 50',[id])).rows.map(row => ({ id: String(row.id),documentId: String(row.document_id),actor: String(row.actor),action: String(row.action),version: postgresNumber(row.version),createdAt: postgresIso(row.created_at) }));
    return { document,audit };
  }
  async function history(client: PoolClient,document: ContentDocument,actor: string,action: string) {
    await client.query('INSERT INTO content_revisions(document_id,version,actor,snapshot) VALUES($1,$2,$3,$4)',[document.id,document.version,actor,JSON.stringify(document)]);
    await client.query('INSERT INTO content_audit(id,document_id,actor,action,version) VALUES($1,$2,$3,$4,$5)',[randomUUID(),document.id,actor,action,document.version]);
  }
  async function transaction<T>(callback: (client: PoolClient) => Promise<T>) {
    try { return await withPostgresTransaction(pool,callback); }
    catch (error) { if ((error as {code?:string})?.code === '23505') throw new ContentError('Đường dẫn nội dung đã tồn tại.',409); throw error; }
  }
  return {
    async listDocuments(input: ContentFilter = {},page = 1,pageSize = 15): Promise<ContentPage> {
      if (input.kind && input.kind !== 'all' && !contentKinds.includes(input.kind)) throw new ContentError('Loại nội dung không hợp lệ.');
      if (input.status && input.status !== 'all' && !contentStatuses.includes(input.status)) throw new ContentError('Trạng thái không hợp lệ.');
      const search = contentText(input.search ?? '',0,120,'Tìm kiếm');
      const params: unknown[] = []; const conditions: string[] = [namespaceClause];
      if (input.kind && input.kind !== 'all') { params.push(input.kind); conditions.push('kind=$' + params.length); }
      if (input.status && input.status !== 'all') { params.push(input.status); conditions.push('status=$' + params.length); }
      if (search) { params.push(search); conditions.push('(strpos(lower(title),lower($' + params.length + '))>0 OR strpos(slug,lower($' + params.length + '))>0)'); }
      const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
      return withPostgresTransaction(pool,async client => {
        const total = postgresNumber((await client.query('SELECT count(*) AS count FROM content_documents' + where,params)).rows[0].count);
        const bounds = postgresBounds(total,page,pageSize,50);
        const rows = (await client.query('SELECT ' + summaryColumns + ' FROM content_documents' + where + ' ORDER BY updated_at DESC,id LIMIT $' + (params.length + 1) + ' OFFSET $' + (params.length + 2),[...params,bounds.pageSize,bounds.offset])).rows;
        return { items: rows.map(summary),total,page: bounds.page,pageSize: bounds.pageSize,pageCount: Math.ceil(total / bounds.pageSize) };
      },{ isolation: 'repeatable read',readOnly: true });
    },
    getDocument(id: string) { return withPostgresTransaction(pool,client => detail(client,id),{ isolation: 'repeatable read',readOnly: true }); },
    async saveDocument(input: unknown,actor: string,id?: string,expectedVersion?: unknown): Promise<ContentDetail> {
      const data = validateContent(input,namespace); if (id !== undefined) { identity(id); contentVersion(expectedVersion); }
      if (data.slug.startsWith('knowledge-') !== (namespace === 'knowledge')) throw new ContentError('Đường dẫn này được dành riêng cho kho tri thức.');
      if (namespace === 'knowledge' && (data.kind !== 'page' || data.target !== '' || data.linkLabel !== '')) throw new ContentError('Nguồn tri thức không được dùng làm nội dung công khai.');
      return transaction(async client => {
        await authorize(client,actor);
        if (id !== undefined) {
          const previous = await read(client,id,true);
          if (previous.version !== expectedVersion) throw conflict();
          if (previous.publishedAt && previous.slug !== data.slug) throw new ContentError('Đường dẫn đã xuất bản được giữ cố định để tránh hỏng liên kết.');
          if (previous.status === 'archived' && data.status === 'published') throw new ContentError('Hãy đưa nội dung lưu trữ về bản nháp trước khi xuất bản.');
          await client.query("UPDATE content_documents SET slug=$1,kind=$2,title=$3,summary=$4,body=$5,status=$6,target=$7,link_label=$8,position=$9,version=version+1,updated_at=clock_timestamp(),published_at=CASE WHEN $6='published' THEN clock_timestamp() ELSE published_at END WHERE id=$10",[data.slug,data.kind,data.title,data.summary,data.body,data.status,data.target,data.linkLabel,data.position,id]);
        } else {
          id = randomUUID();
          await client.query("INSERT INTO content_documents(id,slug,kind,title,summary,body,status,target,link_label,position,published_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,CASE WHEN $7='published' THEN clock_timestamp() ELSE NULL END)",[id,data.slug,data.kind,data.title,data.summary,data.body,data.status,data.target,data.linkLabel,data.position]);
        }
        const result = await read(client,id);
        await history(client,result,actor,result.version === 1 ? 'created' : data.status === 'published' ? 'published' : data.status === 'archived' ? 'archived' : 'updated');
        return detail(client,id);
      });
    },
    async archiveDocuments(items: { id: string; expectedVersion: number }[],actor: string) {
      if (!Array.isArray(items) || items.length < 1 || items.length > 50) throw new ContentError('Chọn từ 1 đến 50 nội dung.');
      if (items.some(item => !item || typeof item !== 'object' || typeof item.id !== 'string')) throw new ContentError('Nội dung cần lưu trữ không hợp lệ.');
      const sorted = items.map(item => ({ id: identity(item.id),expectedVersion: contentVersion(item.expectedVersion) })).sort((a,b) => a.id.localeCompare(b.id));
      if (new Set(sorted.map(item => item.id)).size !== sorted.length) throw new ContentError('Không chọn trùng nội dung.');
      return transaction(async client => {
        await authorize(client,actor);
        for (const item of sorted) {
          const previous = await read(client,item.id,true); if (previous.version !== item.expectedVersion) throw conflict();
          if (previous.status === 'archived') continue;
          await client.query("UPDATE content_documents SET status='archived',version=version+1,updated_at=clock_timestamp() WHERE id=$1",[item.id]);
          await history(client,await read(client,item.id),actor,'archived');
        }
        return { archived: sorted.length };
      });
    },
    async deleteDocument(id: string, expectedVersion: unknown, actor: string) {
      if (namespace !== 'knowledge') throw new ContentError('Chỉ có thể xóa tài liệu trong kho tri thức.',403);
      identity(id); contentVersion(expectedVersion);
      return transaction(async client => {
        await authorize(client,actor);
        const previous = await read(client,id,true);
        if (previous.version !== expectedVersion) throw conflict();
        // Remove the source from use without weakening immutable revision/audit history.
        const row = (await client.query("UPDATE content_documents SET status='archived',deleted_at=clock_timestamp(),updated_at=clock_timestamp(),version=version+1 WHERE id=$1 RETURNING *",[id])).rows[0];
        await history(client,dto(row),actor,'deleted');
        return { deleted: true };
      });
    },
    async getPublished(slug: string): Promise<ContentDocument | null> {
      if (namespace === 'knowledge' || (typeof slug === 'string' && slug.startsWith('knowledge-'))) return null;
      if (typeof slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 100) return null;
      const row = (await pool.query("SELECT * FROM content_documents WHERE slug=$1 AND status='published' AND deleted_at IS NULL",[slug])).rows[0];
      return row ? dto(row) : null;
    },
    async listPublished(kind?: ContentKind,page = 1,pageSize = 20): Promise<ContentPage> {
      if (kind !== undefined && !contentKinds.includes(kind)) throw new ContentError('Loại nội dung không hợp lệ.');
      if (namespace === 'knowledge') return { items: [],total: 0,page: 1,pageSize: Math.min(50,Math.max(1,pageSize)),pageCount: 0 };
      return withPostgresTransaction(pool,async client => {
        const total = postgresNumber((await client.query("SELECT count(*) AS count FROM content_documents WHERE status='published' AND slug NOT LIKE 'knowledge-%' AND ($1::text IS NULL OR kind=$1)",[kind ?? null])).rows[0].count);
        const bounds = postgresBounds(total,page,pageSize,50);
        const rows = (await client.query("SELECT * FROM content_documents WHERE status='published' AND slug NOT LIKE 'knowledge-%' AND ($1::text IS NULL OR kind=$1) ORDER BY position,updated_at DESC,id LIMIT $2 OFFSET $3",[kind ?? null,bounds.pageSize,bounds.offset])).rows;
        return { items: rows.map(summary),total,page: bounds.page,pageSize: bounds.pageSize,pageCount: Math.ceil(total / bounds.pageSize) };
      },{ isolation: 'repeatable read',readOnly: true });
    },
  };
}
export type PostgresContentStore = ReturnType<typeof createPostgresContentStore>;
