import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useCan } from "@refinedev/core";
import type {
  SiteAssetKind,
  SiteAssetSummary,
  SiteConfigDocument,
  SiteThemePreset,
} from "@ai-canvas-cloud/contracts";
import {
  DEFAULT_SITE_CONFIG,
  DEFAULT_SITE_LINK_PATHS,
} from "@ai-canvas-cloud/contracts";
import {
  Button,
  Checkbox,
  Form,
  Input,
  Segmented,
  Select,
  Skeleton,
  Space,
  Switch,
  Modal,
  Grid,
  Tag,
  Typography,
  Tooltip,
  Upload,
} from "antd";
import { RotateCcw, Save, Upload as UploadIcon } from "lucide-react";
import { adminApi, AdminApiError } from "./api";
import { AccessDenied, Feedback } from "./components";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { adminBreadcrumb } from "./adminBreadcrumb";
import { formatDateTime } from "./uiModel";

function errorMessage(error: unknown) {
  return error instanceof AdminApiError ? error.message : "网站设置请求未完成";
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  maxLength = 120,
  extra,
  children,
}: {
  label: string;
  value?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
  extra?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Form.Item label={label} extra={extra}>
      {children ?? (
        <Input
          aria-label={label}
          value={value}
          onChange={(event) => onChange?.(event.target.value)}
          placeholder={placeholder}
          maxLength={maxLength}
          showCount={maxLength <= 300}
        />
      )}
    </Form.Item>
  );
}

function NullableField({
  label,
  value,
  onChange,
  placeholder,
  maxLength = 2048,
  extra,
}: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  placeholder?: string;
  maxLength?: number;
  extra?: ReactNode;
}) {
  return (
    <Field
      label={label}
      value={value ?? ""}
      onChange={(next) => onChange(next || null)}
      placeholder={placeholder}
      maxLength={maxLength}
      extra={extra}
    />
  );
}

function AssetSelector({
  kind,
  label,
  help,
  assets,
  selectedId,
  busy,
  onSelect,
  onUpload,
}: {
  kind: SiteAssetKind;
  label: string;
  help: string;
  assets: SiteAssetSummary[];
  selectedId: string | null;
  busy: boolean;
  onSelect: (id: string | null) => void;
  onUpload: (kind: SiteAssetKind, file: File) => void;
}) {
  const candidates = assets.filter(
    (asset) => asset.kind === kind && asset.status === "completed",
  );
  const selected = candidates.find((asset) => asset.id === selectedId) ?? null;
  return (
    <section className="asset-row">
      <div className="asset-thumbnail">
        <img
          src={selected?.url ?? "/brand/ai-canvas-mark.png"}
          alt={label + "预览"}
        />
      </div>
      <div className="asset-row__description">
        <strong>{label}</strong>
        <span>
          {selected
            ? `${selected.width} x ${selected.height} · ${selected.mimeType}`
            : help}
        </span>
      </div>
      {candidates.length > 0 ? (
        <Select
          className="asset-select"
          aria-label={`选择${label}`}
          value={selectedId ?? ""}
          onChange={(value) => onSelect(value || null)}
          options={[
            { value: "", label: "内置资产" },
            ...candidates.map((asset) => ({
              value: asset.id,
              label: asset.originalFileName,
            })),
          ]}
        />
      ) : null}
      <Space size={6}>
        <Upload
          accept="image/png,image/jpeg,image/webp,image/x-icon,.ico"
          showUploadList={false}
          beforeUpload={(file) => {
            onUpload(kind, file);
            return Upload.LIST_IGNORE;
          }}
        >
          <Button loading={busy} icon={<UploadIcon size={16} />}>
            上传
          </Button>
        </Upload>
        {selected ? (
          <Tooltip title="恢复内置资产">
            <Button
              icon={<RotateCcw size={16} />}
              onClick={() => onSelect(null)}
              aria-label={`恢复内置${label}`}
            />
          </Tooltip>
        ) : null}
      </Space>
    </section>
  );
}

export function SiteConfigView() {
  const { data: access, isLoading: accessLoading } = useCan({
    resource: "site-config",
    action: "site_config.write",
  });
  const [config, setConfig] = useState<SiteConfigDocument>(() =>
    structuredClone(DEFAULT_SITE_CONFIG),
  );
  const [assets, setAssets] = useState<SiteAssetSummary[]>([]);
  const [note, setNote] = useState("");
  const [revision, setRevision] = useState<{
    id: string;
    createdAt: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<SiteAssetKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const { md } = Grid.useBreakpoint();
  const [currentTab, setCurrentTab] = useState("site");
  const [published, setPublished] = useState<SiteConfigDocument | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [retry, setRetry] = useState(0);
  const savedTimer = useRef<number | null>(null);

  useEffect(() => {
    if (accessLoading || !access?.can) {
      setLoading(accessLoading);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([adminApi.siteConfig(), adminApi.siteAssets()])
      .then(([site, assetPage]) => {
        if (!active) return;
        setConfig(site.config);
        setPublished(site.config);
        setRevision(
          site.revision
            ? { id: site.revision.id, createdAt: site.revision.createdAt }
            : null,
        );
        setAssets(assetPage.items);
      })
      .catch((cause) => {
        if (active) setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [access?.can, accessLoading, retry]);

  useEffect(
    () => () => {
      if (savedTimer.current !== null) window.clearTimeout(savedTimer.current);
    },
    [],
  );

  const recordCount = useMemo(
    () => Object.values(config.records).filter(Boolean).length,
    [config.records],
  );

  async function upload(kind: SiteAssetKind, file: File) {
    setUploading(kind);
    setError(null);
    try {
      const result = await adminApi.uploadSiteAsset(kind, file);
      setAssets((current) => [
        result.asset,
        ...current.filter((asset) => asset.id !== result.asset.id),
      ]);
      setConfig((current) => ({
        ...current,
        [kind === "logo" ? "logoAssetId" : "faviconAssetId"]: result.asset.id,
      }));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setUploading(null);
    }
  }

  async function save() {
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const result = await adminApi.publishSiteConfig({
        config,
        note: note || null,
      });
      setConfig(result.config);
      setPublished(result.config);
      setPublishing(false);
      setRevision(
        result.revision
          ? { id: result.revision.id, createdAt: result.revision.createdAt }
          : null,
      );
      setNote("");
      setSaved(true);
      if (savedTimer.current !== null) window.clearTimeout(savedTimer.current);
      savedTimer.current = window.setTimeout(() => setSaved(false), 2000);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  if (!accessLoading && access && !access.can)
    return <AccessDenied message="当前角色无权管理网站设置" />;

  const tabItems = [
    {
      key: "site",
      label: "站点首页",
      children: (
        <ProCard title="站点与首页">
          <Typography.Paragraph type="secondary">
            发布后立即切换公开站点的当前修订。
          </Typography.Paragraph>
          <div className="admin-form-grid">
            <Field
              label="网站名称"
              value={config.siteName}
              maxLength={80}
              onChange={(siteName) =>
                setConfig((current) => ({ ...current, siteName }))
              }
            />
            <Field
              label="短名称"
              value={config.shortName}
              maxLength={32}
              onChange={(shortName) =>
                setConfig((current) => ({ ...current, shortName }))
              }
            />
            <Field
              label="首页标题"
              value={config.home.headline}
              maxLength={80}
              onChange={(headline) =>
                setConfig((current) => ({
                  ...current,
                  home: { ...current.home, headline },
                }))
              }
            />
            <Field
              label="首页主张"
              value={config.home.lead}
              maxLength={120}
              onChange={(lead) =>
                setConfig((current) => ({
                  ...current,
                  home: { ...current.home, lead },
                }))
              }
            />
            <div className="admin-form-grid__wide">
              <Field label="首页描述">
                <Input.TextArea
                  aria-label="首页描述"
                  value={config.home.description}
                  onChange={(event) =>
                    setConfig((current) => ({
                      ...current,
                      home: {
                        ...current.home,
                        description: event.target.value,
                      },
                    }))
                  }
                  maxLength={300}
                  showCount
                  rows={4}
                />
              </Field>
            </div>
            <Field
              label="主操作文字"
              value={config.home.primaryActionLabel}
              maxLength={40}
              onChange={(primaryActionLabel) =>
                setConfig((current) => ({
                  ...current,
                  home: { ...current.home, primaryActionLabel },
                }))
              }
            />
          </div>
        </ProCard>
      ),
    },
    {
      key: "brand",
      label: "品牌素材",
      children: (
        <ProCard title="品牌资产">
          <Typography.Paragraph type="secondary">
            只接受服务端支持的 PNG、JPEG、WebP 或 ICO 文件。
          </Typography.Paragraph>
          <div className="asset-list">
            <AssetSelector
              kind="logo"
              label="主 Logo"
              help="使用内置品牌资产"
              assets={assets}
              selectedId={config.logoAssetId}
              busy={uploading === "logo"}
              onSelect={(logoAssetId) =>
                setConfig((current) => ({ ...current, logoAssetId }))
              }
              onUpload={(kind, file) => void upload(kind, file)}
            />
            <AssetSelector
              kind="favicon"
              label="Favicon"
              help="使用内置站点图标"
              assets={assets}
              selectedId={config.faviconAssetId}
              busy={uploading === "favicon"}
              onSelect={(faviconAssetId) =>
                setConfig((current) => ({ ...current, faviconAssetId }))
              }
              onUpload={(kind, file) => void upload(kind, file)}
            />
          </div>
        </ProCard>
      ),
    },
    {
      key: "features",
      label: "主题与功能",
      children: (
        <ProCard title="主题与功能">
          <Typography.Paragraph type="secondary">
            设置仅对公开站点生效。
          </Typography.Paragraph>
          <div className="control-stack">
            <div className="control-row">
              <div>
                <strong>主题预设</strong>
                <span>决定公开站点的默认外观</span>
              </div>
              <Segmented
                aria-label="公开站点主题预设"
                value={config.themePreset}
                options={[
                  { value: "system", label: "跟随系统" },
                  { value: "light", label: "浅色" },
                  { value: "dark", label: "深色" },
                ]}
                onChange={(themePreset) =>
                  setConfig((current) => ({
                    ...current,
                    themePreset: themePreset as SiteThemePreset,
                  }))
                }
              />
            </div>
            <div className="control-row control-row--top">
              <div>
                <strong>公开导航</strong>
                <span>至少保留一个顶级入口</span>
              </div>
              <Space wrap>
                {(
                  [
                    ["home", "产品"],
                    ["help", "支持"],
                    ["legal", "法律"],
                  ] as const
                ).map(([item, label]) => (
                  <Checkbox
                    key={item}
                    checked={config.navigation.includes(item)}
                    disabled={
                      config.navigation.includes(item) &&
                      config.navigation.length === 1
                    }
                    onChange={(event) =>
                      setConfig((current) => ({
                        ...current,
                        navigation: event.target.checked
                          ? [...current.navigation, item]
                          : current.navigation.filter(
                              (value) => value !== item,
                            ),
                      }))
                    }
                  >
                    {label}
                  </Checkbox>
                ))}
              </Space>
            </div>
            <div className="control-row">
              <div>
                <strong>允许注册</strong>
                <span>控制公开注册入口</span>
              </div>
              <Switch
                aria-label="允许注册"
                checked={config.features.registrationEnabled}
                onChange={(registrationEnabled) =>
                  setConfig((current) => ({
                    ...current,
                    features: { ...current.features, registrationEnabled },
                  }))
                }
              />
            </div>
            <div className="control-row">
              <div>
                <strong>注册邮箱验证码</strong>
                <span>开启后，用户注册时必须填写邮件中的 6 位验证码</span>
              </div>
              <Switch
                aria-label="注册需邮箱验证码"
                checked={config.features.registrationEmailVerificationRequired}
                disabled={!config.features.registrationEnabled}
                onChange={(registrationEmailVerificationRequired) =>
                  setConfig((current) => ({
                    ...current,
                    features: {
                      ...current.features,
                      registrationEmailVerificationRequired,
                    },
                  }))
                }
              />
            </div>
            <div className="control-row">
              <div>
                <strong>反馈入口</strong>
                <span>控制公开站点反馈入口</span>
              </div>
              <Switch
                aria-label="反馈入口"
                checked={config.features.feedbackEnabled}
                onChange={(feedbackEnabled) =>
                  setConfig((current) => ({
                    ...current,
                    features: { ...current.features, feedbackEnabled },
                  }))
                }
              />
            </div>
            <div className="control-row">
              <div>
                <strong>官方接口服务</strong>
                <span>关闭后拒绝新官方任务，并退回尚未执行任务的预留积分</span>
              </div>
              <Switch
                aria-label="官方接口服务"
                checked={config.features.officialGenerationEnabled}
                onChange={(officialGenerationEnabled) =>
                  setConfig((current) => ({
                    ...current,
                    features: {
                      ...current.features,
                      officialGenerationEnabled,
                    },
                  }))
                }
              />
            </div>
          </div>
        </ProCard>
      ),
    },
    {
      key: "links",
      label: "公开链接",
      children: (
        <ProCard title="公开链接">
          <Typography.Paragraph type="secondary">
            前四项留空时使用本站默认路径。填写完整的 HTTP(S)
            地址可跳转到外部页面。
          </Typography.Paragraph>
          <div className="admin-form-grid">
            <NullableField
              label="帮助中心"
              value={config.links.helpUrl}
              onChange={(helpUrl) =>
                setConfig((current) => ({
                  ...current,
                  links: { ...current.links, helpUrl },
                }))
              }
              placeholder={DEFAULT_SITE_LINK_PATHS.helpUrl}
              extra="留空使用当前网站域名 + /help"
            />
            <NullableField
              label="问题反馈"
              value={config.links.feedbackUrl}
              onChange={(feedbackUrl) =>
                setConfig((current) => ({
                  ...current,
                  links: { ...current.links, feedbackUrl },
                }))
              }
              placeholder={DEFAULT_SITE_LINK_PATHS.feedbackUrl}
              extra="留空使用当前网站域名 + /feedback"
            />
            <NullableField
              label="用户协议"
              value={config.links.termsUrl}
              onChange={(termsUrl) =>
                setConfig((current) => ({
                  ...current,
                  links: { ...current.links, termsUrl },
                }))
              }
              placeholder={DEFAULT_SITE_LINK_PATHS.termsUrl}
              extra="留空使用当前网站域名 + /yonghuxieyi"
            />
            <NullableField
              label="隐私政策"
              value={config.links.privacyUrl}
              onChange={(privacyUrl) =>
                setConfig((current) => ({
                  ...current,
                  links: { ...current.links, privacyUrl },
                }))
              }
              placeholder={DEFAULT_SITE_LINK_PATHS.privacyUrl}
              extra="留空使用当前网站域名 + /yinsizhengce"
            />
            <NullableField
              label="账号注销说明"
              value={config.links.accountDeletionUrl}
              onChange={(accountDeletionUrl) =>
                setConfig((current) => ({
                  ...current,
                  links: { ...current.links, accountDeletionUrl },
                }))
              }
              placeholder="https://"
            />
          </div>
        </ProCard>
      ),
    },
    {
      key: "footer",
      label: "页脚与备案",
      children: (
        <ProCard title="页脚与备案">
          <Typography.Paragraph type="secondary">
            已填写 {recordCount} 项主体或备案信息。
          </Typography.Paragraph>
          <div className="admin-form-grid">
            <Field
              label="页脚描述"
              value={config.footer.description}
              maxLength={160}
              onChange={(description) =>
                setConfig((current) => ({
                  ...current,
                  footer: { ...current.footer, description },
                }))
              }
            />
            <Field
              label="版权文字"
              value={config.footer.copyright}
              maxLength={120}
              onChange={(copyright) =>
                setConfig((current) => ({
                  ...current,
                  footer: { ...current.footer, copyright },
                }))
              }
            />
            <NullableField
              label="企业主体"
              value={config.records.companyName}
              onChange={(companyName) =>
                setConfig((current) => ({
                  ...current,
                  records: { ...current.records, companyName },
                }))
              }
              maxLength={120}
            />
            <NullableField
              label="ICP备案"
              value={config.records.icpNumber}
              onChange={(icpNumber) =>
                setConfig((current) => ({
                  ...current,
                  records: { ...current.records, icpNumber },
                }))
              }
              maxLength={120}
            />
            <NullableField
              label="公安备案"
              value={config.records.publicSecurityNumber}
              onChange={(publicSecurityNumber) =>
                setConfig((current) => ({
                  ...current,
                  records: { ...current.records, publicSecurityNumber },
                }))
              }
              maxLength={120}
            />
          </div>
        </ProCard>
      ),
    },
  ];

  const changed = !!published && published !== config;
  const current = tabItems.find((item) => item.key === currentTab);
  return (
    <PageContainer
      title="网站设置"
      breadcrumb={{ items: adminBreadcrumb("site") }}
      extra={
        <Space wrap>
          {md && published && (
            <Typography.Text type="secondary">
              {revision
                ? `上次发布 ${formatDateTime(revision.createdAt)}`
                : "使用默认配置"}
            </Typography.Text>
          )}
          {changed && <Tag color="warning">待发布</Tag>}
          <Button
            type="primary"
            icon={<Save size={16} />}
            disabled={!published || loading || !!uploading}
            loading={saving}
            onClick={() => {
              setError(null);
              setPublishing(true);
            }}
          >
            发布修订
          </Button>
        </Space>
      }
      tabList={tabItems.map(({ key, label }) => ({ key, tab: label }))}
      tabActiveKey={currentTab}
      onTabChange={setCurrentTab}
      tabProps={{ tabBarGutter: md ? 32 : 16 }}
    >
      {!publishing && (
        <Feedback error={error} success={saved ? "网站设置已发布" : null} />
      )}
      {loading ? (
        <ProCard>
          <Skeleton active paragraph={{ rows: 7 }} />
        </ProCard>
      ) : published ? (
        <Form
          key={currentTab}
          component="div"
          layout="vertical"
          requiredMark={false}
          disabled={saving || !!uploading}
        >
          {current?.children}
        </Form>
      ) : (
        <Button onClick={() => setRetry((value) => value + 1)}>
          重新加载配置
        </Button>
      )}
      <Modal
        title="发布网站修订"
        open={publishing}
        okText="确认发布"
        cancelText="取消"
        confirmLoading={saving}
        onCancel={() => {
          if (!saving) setPublishing(false);
        }}
        onOk={() => void save()}
      >
        <Feedback error={error} />
        <Typography.Paragraph>
          所有标签页的设置将一并发布，立即对公开站点生效。
        </Typography.Paragraph>
        <Form component="div" layout="vertical">
          <Field
            label="修订备注"
            value={note}
            maxLength={500}
            placeholder="可选，记录本次调整原因"
            onChange={setNote}
          />
        </Form>
      </Modal>
    </PageContainer>
  );
}
