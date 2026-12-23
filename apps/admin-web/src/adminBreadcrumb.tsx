import { Link } from "react-router";
import {
  ADMIN_GROUPS,
  ADMIN_PAGES,
  adminPath,
  type AdminView,
} from "./navigation";

export function adminBreadcrumb(view: AdminView, detail?: string) {
  const { group, label, path } = ADMIN_PAGES[view];
  return [
    { title: <Link to={adminPath("dashboard")}>首页</Link> },
    ...(group ? [{ title: ADMIN_GROUPS[group] }] : []),
    { title: detail ? <Link to={path}>{label}</Link> : label },
    ...(detail ? [{ title: detail }] : []),
  ];
}
