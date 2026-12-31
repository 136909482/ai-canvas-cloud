// Keep summaries and previews in one snapshot. The scoped page has one extra
// row for the next cursor, which should not trigger a graph read.
export function withProjectPreviews(pageSql: string, limitParameter: number) {
  return `
    WITH RECURSIVE page AS (${pageSql}),
    requested AS (
      SELECT id::uuid AS project_id
      FROM page ORDER BY updated_at DESC, id DESC
      LIMIT ($${limitParameter}::bigint - 1)
    ),
    refs AS (
      SELECT r.project_id, r.node_id, r.reference_role, r.created_at,
             a.id, a.library_purpose, a.asset_kind,
             bool_or(r.reference_role = 'mask' OR a.library_purpose = 'mask')
               OVER (PARTITION BY r.project_id, r.node_id) AS has_mask
      FROM requested
      JOIN asset_references r USING (project_id)
      JOIN assets a ON a.workspace_id = r.workspace_id AND a.id = r.asset_id
      WHERE r.workspace_id = $1
        AND a.status = 'completed' AND a.deleted_at IS NULL
        AND a.mime_type IN ('image/jpeg', 'image/png', 'image/webp')
    ),
    images AS (
      SELECT DISTINCT ON (r.project_id, r.node_id)
             r.project_id, r.node_id, COALESCE(t.id, r.id) AS asset_id
      FROM refs r
      LEFT JOIN asset_derivatives d
        ON d.workspace_id = $1 AND d.parent_asset_id = r.id AND d.relation = 'thumbnail'
      LEFT JOIN assets t
        ON t.workspace_id = d.workspace_id AND t.id = d.child_asset_id
       AND t.status = 'completed' AND t.deleted_at IS NULL
       AND t.library_purpose IN ('thumbnail', 'legacy')
       AND t.mime_type IN ('image/jpeg', 'image/png', 'image/webp')
      WHERE r.library_purpose NOT IN ('mask', 'video')
        AND r.reference_role IN ('thumbnail', 'preview', 'result', 'source')
        -- Older nodes can carry the mask's thumbnail as a separate reference.
        AND (NOT r.has_mask OR r.reference_role IN ('result', 'source'))
        AND NOT EXISTS (
          SELECT 1 FROM asset_derivatives origin
          JOIN assets parent ON parent.workspace_id = origin.workspace_id
                            AND parent.id = origin.parent_asset_id
          WHERE origin.workspace_id = $1 AND origin.child_asset_id = r.id
            AND parent.library_purpose = 'mask'
        )
      ORDER BY r.project_id, r.node_id,
        CASE
          WHEN t.id IS NOT NULL OR r.reference_role = 'thumbnail' OR r.asset_kind = 'thumbnail' THEN 0
          WHEN r.reference_role = 'preview' OR r.asset_kind = 'preview' THEN 1
          WHEN r.reference_role = 'result' THEN 2
          ELSE 3
        END, r.created_at DESC, r.id
    ),
    ranked AS (
      SELECT n.project_id, n.node_id, n.node_type, n.parent_node_id,
             n.position_x, n.position_y, n.width, n.height, i.asset_id,
             row_number() OVER (
               PARTITION BY n.project_id
               ORDER BY (i.asset_id IS NOT NULL) DESC, n.updated_at DESC, n.node_id
             ) AS ordinal
      FROM requested
      JOIN project_nodes n USING (project_id)
      LEFT JOIN images i ON i.project_id = n.project_id AND i.node_id = n.node_id
      WHERE n.deleted_at IS NULL
    ),
    chosen AS (SELECT * FROM ranked WHERE ordinal <= 8),
    -- Follow only the chosen nodes' parent chains. UNION visits each ancestor
    -- once per target even if historical data contains a cycle.
    ancestors AS (
      SELECT project_id, node_id AS target_id, node_id, parent_node_id, position_x, position_y
      FROM chosen
      UNION
      SELECT a.project_id, a.target_id, p.node_id, p.parent_node_id, p.position_x, p.position_y
      FROM ancestors a
      JOIN project_nodes p ON p.project_id = a.project_id AND p.node_id = a.parent_node_id
      WHERE p.deleted_at IS NULL
    ),
    positions AS (
      SELECT project_id, target_id AS node_id, sum(position_x) AS x, sum(position_y) AS y
      FROM ancestors GROUP BY project_id, target_id
    ),
    previews AS (
      SELECT n.project_id, jsonb_agg(jsonb_build_object(
        'id', n.node_id, 'nodeType', n.node_type, 'x', p.x, 'y', p.y,
        'width', COALESCE(n.width, 120), 'height', COALESCE(n.height, 90),
        'assetId', n.asset_id
      ) ORDER BY n.ordinal) AS nodes
      FROM chosen n JOIN positions p USING (project_id, node_id)
      GROUP BY n.project_id
    )
    SELECT page.*, COALESCE(previews.nodes, '[]'::jsonb) AS preview_nodes
    FROM page LEFT JOIN previews ON previews.project_id = page.id::uuid
    ORDER BY page.updated_at DESC, page.id DESC
  `;
}
