import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { Server, ShieldCheck, Zap } from "lucide-react";
import {
  getNodeModelIssueLabel,
  getOfficialModelsForCategory,
  getSelectableModelGroups,
  getSelectableModels,
  getSelectableProviderProfiles,
  NODE_MODEL_SELECTION_LABELS,
  type NodeModelSelection,
} from "@/features/settings/nodeModelSelection";
import type {
  ApiConfig,
  ModelCategory,
  ModelEntry,
  ProviderProfileConfig,
} from "@/types";
import { ModelOptionIcon } from "@/components/icons/ModelOptionIcon";
import { InlineSelect, type InlineSelectOption } from "./InlineSelect";
import { fetchOfficialModels } from "@/features/officialGeneration/api";
import {
  currentModelStatus,
  useModelHealth,
} from "@/features/officialGeneration/modelHealth";
import { getOfficialModelCreditCost } from "@/features/officialGeneration/modelPricing";
import {
  isOfficialModelReference,
  serializeModelSelectionRef,
} from "@/features/officialGeneration/modelReference";
import {
  getOfficialGenerationRevision,
  setOfficialGenerationRuntime,
  useOfficialGenerationRuntime,
} from "@/features/officialGeneration/runtime";

const EMPTY_PROVIDER_VALUE = "__provider-empty__";
const EMPTY_MODEL_VALUE = "__model-empty__";

function modelTriggerLabel(name: string, detail: string) {
  if (!detail || name === detail) return name;
  return (
    <>
      <span className="block">{name}</span>
      <span className="block text-[10px] leading-3 font-normal text-[var(--text-muted)]">
        {detail}
      </span>
    </>
  );
}

function ImageModelStatus({ id }: { id: string }) {
  const status = currentModelStatus(useModelHealth(), id);
  return (
    <span
      className="inline-flex min-w-[3.2rem] items-center gap-1 text-[10px] font-normal text-[var(--text-muted)]"
      data-tooltip={
        status
          ? `近 1 小时${status.label} · 在「官方模型状态」查看 24 小时记录`
          : undefined
      }
    >
      <span
        aria-hidden
        className={`size-1.5 rounded-full ${status?.tone === "ok" ? "bg-emerald-500" : status?.tone === "mixed" ? "bg-emerald-400" : status?.tone === "failed" ? "bg-rose-500" : "bg-[var(--text-muted)]"}`}
      />
      {status?.label ?? "—"}
    </span>
  );
}

type NodeModelSelectorProps = {
  category: ModelCategory;
  config: ApiConfig;
  selection: NodeModelSelection;
  onSelectModel: (modelEntryId: string) => void;
  stopCanvasGesture: (event: SyntheticEvent) => void;
  providerAriaLabel: string;
  modelAriaLabel: string;
  className?: string;
  menuClassName?: string;
  menuPlacement?: "top" | "bottom";
  renderModelIcon?: (model: ModelEntry) => ReactNode;
  layout?: "split" | "grouped";
  resolution?: string;
  appearance?: "default" | "ghost";
};

function getProviderOption(
  profile: ProviderProfileConfig,
  selectableProviderIds: Set<string>,
): InlineSelectOption {
  return {
    value: profile.id,
    label: profile.name,
    icon: <Server className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />,
    disabled: !selectableProviderIds.has(profile.id),
  };
}

export function NodeModelSelector({
  category,
  config,
  selection,
  onSelectModel,
  stopCanvasGesture,
  providerAriaLabel,
  modelAriaLabel,
  className = "",
  menuClassName = "min-w-[210px]",
  menuPlacement,
  renderModelIcon,
  layout = "split",
  resolution = "1K",
  appearance = "default",
}: NodeModelSelectorProps) {
  const officialRuntime = useOfficialGenerationRuntime();
  const officialEnabled =
    officialRuntime.preferences?.effectiveEnabled === true;
  const officialModelCatalog = useMemo(
    () => getOfficialModelsForCategory(officialRuntime.models, category),
    [officialRuntime.models, category],
  );
  const officialModels = useMemo(
    () => (officialEnabled ? officialModelCatalog : []),
    [officialEnabled, officialModelCatalog],
  );
  useEffect(() => {
    if (category !== "image") return;
    const requestRevision = getOfficialGenerationRevision();
    void fetchOfficialModels()
      .then((response) => {
        if (getOfficialGenerationRevision() !== requestRevision) return;
        setOfficialGenerationRuntime(response);
      })
      .catch(() => undefined);
  }, [category]);
  const selectableProfiles = useMemo(
    () => getSelectableProviderProfiles(config, category),
    [category, config],
  );
  const selectableProviderIds = useMemo(
    () => new Set(selectableProfiles.map((profile) => profile.id)),
    [selectableProfiles],
  );
  const [activeProviderId, setActiveProviderId] = useState(
    selection.selectedProvider?.id ?? "",
  );
  const [modelWasCleared, setModelWasCleared] = useState(false);
  const previousReference = useRef(selection.reference);

  useEffect(() => {
    if (previousReference.current === selection.reference) return;
    previousReference.current = selection.reference;

    if (selection.reference) {
      setModelWasCleared(false);
      setActiveProviderId(selection.selectedProvider?.id ?? "");
      return;
    }

    if (!modelWasCleared) {
      setActiveProviderId("");
    }
  }, [modelWasCleared, selection.reference, selection.selectedProvider?.id]);

  const providerOptions = useMemo<InlineSelectOption[]>(() => {
    const profiles = [...selectableProfiles];
    if (
      selection.selectedProvider &&
      !profiles.some((profile) => profile.id === selection.selectedProvider?.id)
    ) {
      profiles.unshift(selection.selectedProvider);
    }

    if (profiles.length === 0) {
      return [
        {
          value: EMPTY_PROVIDER_VALUE,
          label: NODE_MODEL_SELECTION_LABELS.noAvailableProvider,
          disabled: true,
        },
      ];
    }

    return profiles.map((profile) =>
      getProviderOption(profile, selectableProviderIds),
    );
  }, [selectableProfiles, selectableProviderIds, selection.selectedProvider]);

  const selectableModels = useMemo(
    () =>
      activeProviderId
        ? getSelectableModels(config, category, activeProviderId)
        : [],
    [activeProviderId, category, config],
  );
  const modelValue = modelWasCleared
    ? EMPTY_MODEL_VALUE
    : selection.reference || EMPTY_MODEL_VALUE;
  const groupedModelValue = modelWasCleared
    ? EMPTY_MODEL_VALUE
    : selection.modelEntryId || selection.reference || EMPTY_MODEL_VALUE;
  const modelOptions = useMemo<InlineSelectOption[]>(() => {
    const options: InlineSelectOption[] = [];
    const selectedModelIsShown = selectableModels.some(
      (model) => model.id === modelValue,
    );

    if (
      modelValue !== EMPTY_MODEL_VALUE &&
      !selectedModelIsShown &&
      !modelWasCleared
    ) {
      const issueLabel = getNodeModelIssueLabel(selection);
      options.push({
        value: modelValue,
        label: selection.selectedModel
          ? `${selection.selectedModel.displayName || selection.selectedModel.modelId} / ${issueLabel}`
          : issueLabel,
        disabled: true,
      });
    }

    options.push(
      ...selectableModels.map((model) => {
        const providerName = model.providerProfileId
          ? (config.providerProfiles.find(
              (profile) => profile.id === model.providerProfileId,
            )?.name ?? NODE_MODEL_SELECTION_LABELS.noProvider)
          : NODE_MODEL_SELECTION_LABELS.noProvider;
        const modelLabel = model.displayName || model.modelId;
        return {
          value: model.id,
          label: `${modelLabel} · ${providerName}`,
          title: `${modelLabel} / ${providerName}`,
          triggerLabel: modelTriggerLabel(modelLabel, providerName),
          icon: renderModelIcon?.(model) ?? <ModelOptionIcon model={model} />,
        };
      }),
    );

    if (options.length === 0) {
      options.push({
        value: EMPTY_MODEL_VALUE,
        label: activeProviderId
          ? NODE_MODEL_SELECTION_LABELS.noAvailableModel
          : NODE_MODEL_SELECTION_LABELS.noModel,
        disabled: true,
      });
    }

    return options;
  }, [
    activeProviderId,
    modelValue,
    modelWasCleared,
    selectableModels,
    config.providerProfiles,
    selection,
    renderModelIcon,
  ]);

  const groupedModels = useMemo(
    () => getSelectableModelGroups(config, category),
    [category, config],
  );
  const groupedModelOptions = useMemo<InlineSelectOption[]>(() => {
    const options: InlineSelectOption[] = [];
    const selectableModelIds = new Set(
      groupedModels.flatMap((group) => group.models.map((model) => model.id)),
    );
    for (const official of officialModels) {
      selectableModelIds.add(
        serializeModelSelectionRef({
          source: "official",
          modelId: official.id,
        }),
      );
    }

    if (groupedModelValue === EMPTY_MODEL_VALUE) {
      options.push({
        value: EMPTY_MODEL_VALUE,
        label: NODE_MODEL_SELECTION_LABELS.noModel,
        disabled: true,
      });
    }

    if (
      groupedModelValue !== EMPTY_MODEL_VALUE &&
      !selectableModelIds.has(groupedModelValue)
    ) {
      const officialUnavailable = isOfficialModelReference(groupedModelValue);
      const issueLabel = getNodeModelIssueLabel(selection);
      const unavailableOfficialModel = officialUnavailable
        ? officialModelCatalog.find(
            (model) =>
              serializeModelSelectionRef({
                source: "official",
                modelId: model.id,
              }) === groupedModelValue,
          )
        : null;
      const selectedModelLabel =
        unavailableOfficialModel?.name ||
        selection.selectedModel?.modelId ||
        (officialUnavailable ? "平台模型" : issueLabel);
      const providerLabel = selection.selectedProvider?.name || issueLabel;
      options.push({
        value: groupedModelValue,
        label: providerLabel,
        title: [selectedModelLabel, providerLabel, issueLabel]
          .filter(Boolean)
          .join(" / "),
        triggerLabel: modelTriggerLabel(selectedModelLabel, issueLabel),
        triggerIcon: selection.selectedModel
          ? (renderModelIcon?.(selection.selectedModel) ?? (
              <ModelOptionIcon model={selection.selectedModel} />
            ))
          : undefined,
        group: selection.selectedModel
          ? {
              key: `unavailable:${selection.selectedModel.modelId}`,
              label: selection.selectedModel.modelId,
              icon: renderModelIcon?.(selection.selectedModel) ?? (
                <ModelOptionIcon model={selection.selectedModel} />
              ),
            }
          : unavailableOfficialModel
            ? {
                key: `unavailable:official:${unavailableOfficialModel.id}`,
                label: unavailableOfficialModel.name,
                icon: <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />,
              }
            : undefined,
        disabled: true,
      });
    }

    for (const official of officialModels) {
      const value = serializeModelSelectionRef({
        source: "official",
        modelId: official.id,
      });
      const price = getOfficialModelCreditCost(
        value,
        resolution,
        officialModels,
      );
      options.push({
        value,
        label: official.name,
        title: `${official.name} / 平台模型${price ? ` / ${price} 积分` : ""}`,
        triggerLabel: official.name,
        triggerIcon: <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />,
        triggerTrailing: (
          <span className="shrink-0 text-[10px] leading-none font-medium text-[var(--text-secondary)]">
            {price ? (
              <span className="inline-flex items-center gap-0.5">
                <span className="relative top-px">{price}</span>
                <Zap
                  className="h-3 w-3 shrink-0 fill-current"
                  aria-label="积分"
                />
              </span>
            ) : (
              "不可用"
            )}
          </span>
        ),
        trailing: price ? (
          <>
            <ImageModelStatus id={official.id} />
            <span className="inline-flex items-center gap-0.5 text-[10px] leading-none font-normal text-[var(--text-secondary)]">
              <span className="relative top-px">{price}</span>
              <Zap
                className="h-3 w-3 shrink-0 fill-current"
                aria-label="积分"
              />
            </span>
          </>
        ) : (
          <span className="text-[10px] font-normal text-[var(--text-muted)]">
            不可用
          </span>
        ),
        group: {
          key: "official",
          label: "平台模型",
          icon: <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />,
        },
        disabled: !price,
      });
    }

    for (const group of groupedModels) {
      for (const model of group.models) {
        const provider = model.providerProfileId
          ? config.providerProfiles.find(
              (profile) => profile.id === model.providerProfileId,
            )
          : null;
        const providerName =
          provider?.name ?? NODE_MODEL_SELECTION_LABELS.noProvider;

        options.push({
          value: model.id,
          label: providerName,
          title: `${group.modelId} / ${providerName}`,
          icon: (
            <Server className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          ),
          triggerLabel: modelTriggerLabel(group.modelId, providerName),
          triggerIcon: renderModelIcon?.(model) ?? (
            <ModelOptionIcon model={model} />
          ),
          section: {
            key: "custom",
            label: "我的模型",
            icon: <Server className="h-3.5 w-3.5 text-[var(--text-muted)]" />,
          },
          group: {
            key: `custom:${group.modelId}`,
            label: group.modelId,
            icon: renderModelIcon?.(model) ?? <ModelOptionIcon model={model} />,
          },
        });
      }
    }

    if (options.length === 0) {
      options.push({
        value: EMPTY_MODEL_VALUE,
        label: NODE_MODEL_SELECTION_LABELS.noAvailableModel,
        disabled: true,
      });
    }

    return options;
  }, [
    config.providerProfiles,
    groupedModelValue,
    groupedModels,
    officialModels,
    officialModelCatalog,
    resolution,
    renderModelIcon,
    selection,
  ]);

  const providerPickerDisabled =
    providerOptions.length === 1 && providerOptions[0]?.disabled === true;
  const modelPickerDisabled =
    !activeProviderId ||
    (modelOptions.length === 1 && modelOptions[0]?.disabled === true);
  const groupedModelPickerDisabled =
    groupedModelOptions.length === 1 &&
    groupedModelOptions[0]?.disabled === true;

  if (layout === "grouped") {
    return (
      <div className={`min-w-0 ${className}`}>
        <InlineSelect
          wrapLabels
          value={groupedModelValue}
          appearance={appearance}
          options={groupedModelOptions}
          ariaLabel={modelAriaLabel}
          disabled={groupedModelPickerDisabled}
          onChange={(modelEntryId) => {
            setModelWasCleared(false);
            onSelectModel(modelEntryId);
          }}
          stopCanvasGesture={stopCanvasGesture}
          menuClassName={menuClassName}
          menuPlacement={menuPlacement ?? "top"}
        />
      </div>
    );
  }

  return (
    <div className={`grid min-w-0 grid-cols-2 gap-1.5 ${className}`}>
      <InlineSelect
        wrapLabels
        value={activeProviderId || EMPTY_PROVIDER_VALUE}
        options={providerOptions}
        ariaLabel={providerAriaLabel}
        disabled={providerPickerDisabled}
        onChange={(providerProfileId) => {
          setModelWasCleared(true);
          setActiveProviderId(providerProfileId);
          if (selection.issue !== "unbound") onSelectModel("");
        }}
        stopCanvasGesture={stopCanvasGesture}
        menuClassName={menuClassName}
        menuPlacement={menuPlacement}
      />

      <InlineSelect
        wrapLabels
        value={modelValue}
        options={modelOptions}
        ariaLabel={modelAriaLabel}
        disabled={modelPickerDisabled}
        onChange={(modelEntryId) => {
          setModelWasCleared(false);
          onSelectModel(modelEntryId);
        }}
        stopCanvasGesture={stopCanvasGesture}
        menuClassName={menuClassName}
        menuPlacement={menuPlacement}
      />
    </div>
  );
}
