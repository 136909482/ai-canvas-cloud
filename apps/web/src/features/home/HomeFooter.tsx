import type { SiteConfigDocument } from "@ai-canvas-cloud/contracts/site-config";
import { getPublicPageHref } from "@/features/public/publicPages";
import s from "./HomePage.module.css";

export function HomeFooter({ config }: { config: SiteConfigDocument }) {
  const { footer, links, features, navigation, records, home } = config;
  return (
    <footer className={s.footer}>
      <details>
        <summary>关于 {config.shortName}</summary>
        <strong>{home.lead}</strong>
        <p>{home.description}</p>
        <p>{footer.description}</p>
      </details>
      <div>
        {navigation.includes("help") && (
          <>
            <a href={getPublicPageHref(config, "help")}>帮助中心</a>
            {features.feedbackEnabled && (
              <a href={getPublicPageHref(config, "feedback")}>问题反馈</a>
            )}
          </>
        )}
        {navigation.includes("legal") && (
          <>
            <a href={getPublicPageHref(config, "terms")}>用户协议</a>
            <a href={getPublicPageHref(config, "privacy")}>隐私政策</a>
            {links.accountDeletionUrl && (
              <a href={links.accountDeletionUrl}>账号注销说明</a>
            )}
          </>
        )}
      </div>
      <div>
        <span>{footer.copyright}</span>
        {[
          records.companyName,
          records.icpNumber,
          records.publicSecurityNumber,
        ].map((text, i) => text && <span key={i}>{text}</span>)}
      </div>
    </footer>
  );
}
