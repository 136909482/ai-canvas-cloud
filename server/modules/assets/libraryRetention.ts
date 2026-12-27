// These fragments take trusted SQL aliases only; never interpolate request data.
function checkedAlias(alias: string) {
  if (!/^[a-z][a-z0-9_]*$/.test(alias)) throw new Error("Invalid SQL alias");
  return alias;
}

function relatedLibraryItems(alias: string, condition: string) {
  const a = checkedAlias(alias);
  return `(EXISTS (
    SELECT 1 FROM asset_library_items library_item
    WHERE library_item.workspace_id = ${a}.workspace_id
      AND library_item.asset_id = ${a}.id
      AND (${condition})
  ) OR EXISTS (
    SELECT 1 FROM asset_derivatives library_derivative
    JOIN asset_library_items library_item
      ON library_item.workspace_id = library_derivative.workspace_id
     AND library_item.asset_id = library_derivative.parent_asset_id
    WHERE library_derivative.workspace_id = ${a}.workspace_id
      AND library_derivative.child_asset_id = ${a}.id
      AND (${condition})
  ))`;
}

export function assetLibraryRetentionSql(alias: string) {
  return relatedLibraryItems(
    alias,
    "library_item.state = 'active' OR (library_item.state = 'trash' AND library_item.trash_expires_at > now())",
  );
}

export function assetLibraryHistorySql(alias: string) {
  return relatedLibraryItems(alias, "true");
}

export function assetLibraryReleaseTimeSql(alias: string) {
  const a = checkedAlias(alias);
  return `GREATEST((SELECT MAX(library_item.trash_expires_at)
    FROM asset_library_items library_item
    WHERE library_item.workspace_id = ${a}.workspace_id
      AND library_item.asset_id = ${a}.id
      AND library_item.state IN ('trash', 'expired')
    ), (SELECT MAX(library_item.trash_expires_at)
      FROM asset_derivatives library_derivative
      JOIN asset_library_items library_item
        ON library_item.workspace_id = library_derivative.workspace_id
       AND library_item.asset_id = library_derivative.parent_asset_id
      WHERE library_derivative.workspace_id = ${a}.workspace_id
        AND library_derivative.child_asset_id = ${a}.id
        AND library_item.state IN ('trash', 'expired')
    ))`;
}

export function assetDerivativeReleaseTimeSql(alias: string) {
  const a = checkedAlias(alias);
  return `(SELECT MAX(GREATEST(protected_parent.quota_released_at,
      protected_parent.deleted_at, protected_parent.updated_at))
    FROM asset_derivatives protected_derivative
    JOIN assets protected_parent
      ON protected_parent.workspace_id = protected_derivative.workspace_id
     AND protected_parent.id = protected_derivative.parent_asset_id
    WHERE protected_derivative.workspace_id = ${a}.workspace_id
      AND protected_derivative.child_asset_id = ${a}.id)`;
}

function currentReferenceSql(alias: string) {
  return `(EXISTS (
    SELECT 1 FROM asset_references protected_reference
    JOIN projects protected_project
      ON protected_project.workspace_id = protected_reference.workspace_id
     AND protected_project.id = protected_reference.project_id
    WHERE protected_reference.workspace_id = ${alias}.workspace_id
      AND protected_reference.asset_id = ${alias}.id
      AND protected_project.deleted_at IS NULL
  ) OR EXISTS (
    SELECT 1 FROM official_generation_tasks protected_task
    WHERE protected_task.workspace_id = ${alias}.workspace_id
      AND protected_task.result_asset_id = ${alias}.id
      AND protected_task.status = 'succeeded'
      AND protected_task.acknowledged_at IS NULL
      AND protected_task.result_protected_until > now()
  ))`;
}

export function assetLibraryBillableReferenceSql(alias: string) {
  const a = checkedAlias(alias);
  return `(${currentReferenceSql(a)} OR EXISTS (
    SELECT 1 FROM asset_derivatives protected_derivative
    JOIN assets protected_parent
      ON protected_parent.workspace_id = protected_derivative.workspace_id
     AND protected_parent.id = protected_derivative.parent_asset_id
    WHERE protected_derivative.workspace_id = ${a}.workspace_id
      AND protected_derivative.child_asset_id = ${a}.id
      AND ${currentReferenceSql("protected_parent")}
  ))`;
}

export function assetDerivativeRetentionSql(alias: string) {
  const a = checkedAlias(alias);
  return `EXISTS (
    SELECT 1 FROM asset_derivatives protected_derivative
    JOIN assets protected_parent
      ON protected_parent.workspace_id = protected_derivative.workspace_id
     AND protected_parent.id = protected_derivative.parent_asset_id
    WHERE protected_derivative.workspace_id = ${a}.workspace_id
      AND protected_derivative.child_asset_id = ${a}.id
      AND (${currentReferenceSql("protected_parent")} OR EXISTS (
        SELECT 1 FROM project_snapshots protected_snapshot
        JOIN projects protected_project ON protected_project.id = protected_snapshot.project_id
        WHERE protected_project.workspace_id = ${a}.workspace_id
          AND protected_project.deleted_at IS NULL AND protected_snapshot.is_valid
          AND protected_snapshot.asset_manifest_json ? protected_parent.id::text
      ) OR EXISTS (
        SELECT 1 FROM community_posts protected_post
        WHERE protected_post.source_workspace_id = ${a}.workspace_id
          AND protected_post.asset_id = protected_parent.id
          AND protected_post.status IN ('pending_review', 'published')
      ))
  )`;
}
