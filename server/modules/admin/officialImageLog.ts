import {
  ADMIN_IMAGE_TASK_PAGE_SIZE,
  ADMIN_IMAGE_TASK_MAX_PAGE,
  type AdminImageTaskPage,
  type AdminImageTaskQuery,
} from "@ai-canvas-cloud/contracts";
import type { DbPool } from "../../db/postgres.js";

// Keep the projection explicit. The admin DB role cannot select task envelopes.
export async function readOfficialImageLog(
  pool: DbPool,
  query: AdminImageTaskQuery,
): Promise<AdminImageTaskPage> {
  const keyword = query.keyword?.trim() ?? "";
  const taskId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(keyword)
    ? keyword
    : null;
  const userNo =
    /^[1-9]\d{0,18}$/.test(keyword) && BigInt(keyword) <= 9223372036854775807n
      ? keyword
      : null;
  const page = Number.isSafeInteger(query.page)
    ? Math.min(ADMIN_IMAGE_TASK_MAX_PAGE, Math.max(1, query.page ?? 1))
    : 1;
  const cacheFilter = keyword && !taskId && !query.skipTotal;
  const result = await pool.query<AdminImageTaskPage>(
    `
    WITH matching_providers AS MATERIALIZED (
      SELECT id FROM public.official_provider_revisions WHERE $2::text<>'' AND strpos(lower(display_name),lower($2))>0
    ), filtered AS ${cacheFilter ? "MATERIALIZED" : "NOT MATERIALIZED"} (
      SELECT t.id,t.created_at FROM public.official_generation_tasks t
      WHERE ($1::text IS NULL OR t.status=$1)
        AND ($7::uuid IS NULL OR t.id=$7)
        AND ($2::text='' OR $7::uuid IS NOT NULL OR strpos(lower(t.model_public_name),lower($2))>0
          OR t.user_id IN (SELECT u.id FROM public."user" u WHERE u.user_no=$8::bigint)
          OR t.id IN (SELECT a.task_id FROM public.official_image_attempts a JOIN matching_providers p ON p.id=a.provider_revision_id))
        AND (NOT $3::boolean OR EXISTS (
          SELECT 1 FROM public.official_image_attempts a WHERE a.task_id=t.id AND a.status='failed'))
    ), page AS (
      SELECT id FROM filtered ORDER BY created_at DESC,id DESC LIMIT ${ADMIN_IMAGE_TASK_PAGE_SIZE} OFFSET $4
    ), requested AS (
      SELECT id,true AS listed FROM page
      UNION ALL SELECT $6::uuid,false WHERE $6::uuid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM page WHERE id=$6)
    ), entries AS MATERIALIZED (
      SELECT t.id,t.created_at,r.listed,jsonb_build_object(
        'id',t.id,'modelName',t.model_public_name,'userNo',u.user_no::text,
        'operationType',t.operation_type,'resolution',t.resolution,'price',t.price,
        'status',t.status,'billingStatus',t.billing_status,'failureCategory',t.failure_category,
        'createdAt',t.created_at,'startedAt',t.started_at,'completedAt',t.completed_at,
        'attempts', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'priority',a.priority,'providerName',p.display_name,
            'imageApiProtocol',a.image_api_protocol,'status',a.status,'reason',a.reason,
            'startedAt',a.started_at,'completedAt',a.completed_at,'httpStatus',a.http_status
          ) ORDER BY a.priority)
          FROM public.official_image_attempts a JOIN public.official_provider_revisions p ON p.id=a.provider_revision_id
          WHERE a.task_id=t.id
        ), '[]'::jsonb)
      ) AS item
      FROM requested r JOIN public.official_generation_tasks t ON t.id=r.id
      JOIN public."user" u ON u.id=t.user_id
    )
    SELECT CASE WHEN $5::boolean THEN NULL ELSE (SELECT count(id)::int FROM filtered) END AS total,
      COALESCE(jsonb_agg(item ORDER BY created_at DESC,id DESC) FILTER(WHERE listed),'[]'::jsonb) AS items,
      (SELECT item FROM entries WHERE id=$6) AS detail FROM entries
  `,
    [
      query.status ?? null,
      keyword,
      query.withFailures ?? false,
      (page - 1) * ADMIN_IMAGE_TASK_PAGE_SIZE,
      query.skipTotal ?? false,
      query.detailId ?? null,
      taskId,
      userNo,
    ],
  );
  return result.rows[0] ?? { items: [], total: 0 };
}
