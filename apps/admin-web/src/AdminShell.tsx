import { useEffect, useMemo, type ReactNode } from "react";
import type { AdminSessionResponse } from "@ai-canvas-cloud/contracts";
import {
  AppstoreOutlined,
  ControlOutlined,
  CreditCardOutlined,
  DashboardOutlined,
  LogoutOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { ProLayout, type MenuDataItem } from "@ant-design/pro-components";
import { Dropdown, Grid } from "antd";
import { Link, useLocation, useNavigate } from "react-router";
import {
  ADMIN_PAGES,
  adminPath,
  groupsForRole,
  pageForPath,
  type AdminGroup,
} from "./navigation";
import { ROLE_LABELS } from "./uiModel";

const groupIcons: Record<AdminGroup, ReactNode> = {
  operations: <AppstoreOutlined />,
  models: <ControlOutlined />,
  credits: <CreditCardOutlined />,
  settings: <SettingOutlined />,
  security: <SafetyCertificateOutlined />,
};

export function AdminShell({
  session,
  onLogout,
  children,
}: {
  session: AdminSessionResponse;
  onLogout: () => void;
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { md } = Grid.useBreakpoint();
  const { role, username } = session.admin;
  const current = pageForPath(pathname);
  const route = useMemo(() => {
    const menu: MenuDataItem[] = [
      {
        path: adminPath("dashboard"),
        name: ADMIN_PAGES.dashboard.label,
        icon: <DashboardOutlined />,
      },
    ];
    for (const { key, label, children } of groupsForRole(role)) {
      menu.push({
        path: `/groups/${key}`,
        name: label,
        icon: groupIcons[key],
        children: children.map((page) => ({
          path: page.path,
          name: page.label,
        })),
      });
    }
    return { path: "/", children: menu };
  }, [role]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <ProLayout
      title="AI Canvas"
      logo="/brand/ai-canvas-mark.png"
      layout="mix"
      navTheme="light"
      fixedHeader
      fixSiderbar
      siderWidth={224}
      locale="zh-CN"
      menu={{ locale: false }}
      route={route}
      location={{
        pathname: current?.path ?? pathname,
      }}
      onMenuHeaderClick={() => void navigate("/dashboard")}
      menuItemRender={(item, dom) => (
        <Link
          to={item.path!}
          onClick={item.isMobile ? item.onClick : undefined}
        >
          {dom}
        </Link>
      )}
      token={{
        pageContainer: {
          paddingInlinePageContainerContent: md ? 24 : 12,
          paddingBlockPageContainerContent: md ? 20 : 12,
        },
        sider: {
          colorBgMenuItemSelected: "#e6f4ff",
          colorTextMenuSelected: "#1677ff",
        },
      }}
      avatarProps={{
        icon: <UserOutlined />,
        title: md ? username : undefined,
        render: (_, avatar) => (
          <Dropdown
            trigger={["click"]}
            menu={{
              items: [
                {
                  key: "identity",
                  disabled: true,
                  label: `${username} · ${ROLE_LABELS[role]}`,
                },
                { type: "divider" },
                {
                  key: "security",
                  icon: <SafetyCertificateOutlined />,
                  label: ADMIN_PAGES.security.label,
                  onClick: () => void navigate(adminPath("security")),
                },
                {
                  key: "logout",
                  icon: <LogoutOutlined />,
                  label: "退出登录",
                  onClick: onLogout,
                },
              ],
            }}
          >
            <button
              type="button"
              className="admin-account"
              aria-label="管理员菜单"
            >
              {avatar}
            </button>
          </Dropdown>
        ),
      }}
    >
      {children}
    </ProLayout>
  );
}
