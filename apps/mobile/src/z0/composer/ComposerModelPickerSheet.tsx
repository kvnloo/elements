/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import type { ModelSelection } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { memo, useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { groupByProvider, type ModelOption } from "../../lib/modelOptions";
import { z0Haptics } from "../gestures/z0Haptics";
import { GLASS_MODES, glassSurfaceStyle, tintRgba, useGlassColorMode } from "../glass/glassV2";
import {
  favoriteKey,
  isGroupExpanded,
  MODEL_FAMILY_CHIPS,
  modelFamily,
  modelMatchesQuery,
  type ModelFamily,
} from "./modelPickerLogic";
import { toggleZ0FavoriteModel, useZ0FavoriteModels } from "./z0FavoriteModelsStore";

/**
 * Glass thumb-zone sheet to switch the global default (or attached thread) agent harness and
 * model: sticky search, harness-family chips, pinned favorites and collapsible provider groups.
 */
export const ComposerModelPickerSheet = memo(function ComposerModelPickerSheet({
  visible,
  options,
  selected,
  targetLabel,
  onSelect,
  onClose,
}: {
  readonly visible: boolean;
  readonly options: ReadonlyArray<ModelOption>;
  readonly selected: ModelSelection | null;
  readonly targetLabel: string;
  readonly onSelect: (option: ModelOption) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const mode = useGlassColorMode();
  const tokens = GLASS_MODES[mode];
  const favorites = useZ0FavoriteModels();
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState<ModelFamily>("all");
  const [toggled, setToggled] = useState<ReadonlySet<string>>(() => new Set());

  const fg = tokens.ink;
  const muted = tintRgba(tokens.ink, 0.72);
  const border = tintRgba(tokens.rimA, 0.32);
  const searching = query.trim().length > 0 || family !== "all";

  const visibleOptions = useMemo(() => options.filter((option) => !option.isHidden), [options]);

  const groups = useMemo(() => {
    return groupByProvider(visibleOptions)
      .filter(
        (group) =>
          family === "all" ||
          modelFamily({
            providerDriver: group.models[0]?.providerDriver,
            providerKey: group.providerKey,
            providerLabel: group.providerLabel,
          }) === family,
      )
      .map((group) => ({
        ...group,
        models: group.models.filter((option) =>
          modelMatchesQuery(query, option, group.providerLabel),
        ),
      }))
      .filter((group) => group.models.length > 0);
  }, [visibleOptions, family, query]);

  const favoriteOptions = useMemo(
    () =>
      groups
        .flatMap((group) => group.models)
        .filter((option) => favorites.includes(favoriteKey(option.selection))),
    [groups, favorites],
  );

  const activeProviderKey =
    selected === null
      ? null
      : (visibleOptions.find((option) => option.selection.instanceId === selected.instanceId)
          ?.providerKey ?? null);

  const renderRow = (option: ModelOption, idx: number, keyPrefix: string) => {
    const active =
      selected !== null &&
      option.selection.instanceId === selected.instanceId &&
      option.selection.model === selected.model;
    const starred = favorites.includes(favoriteKey(option.selection));
    const badge = option.providerBadge;
    return (
      <View
        key={`${keyPrefix}${option.key}`}
        style={[
          styles.row,
          idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: border },
          active && { backgroundColor: tintRgba(tokens.accent, 0.16) },
          { opacity: option.isUnavailable ? 0.5 : 1 },
        ]}
      >
        <Pressable
          testID={`z0-model-option-${keyPrefix}${option.key}`}
          accessibilityRole="button"
          accessibilityState={{ selected: active, disabled: option.isUnavailable }}
          disabled={option.isUnavailable}
          onPress={() => {
            z0Haptics.tick();
            onSelect(option);
            onClose();
          }}
          style={styles.rowMain}
        >
          <View style={styles.rowIcon}>
            {badge?.showBadge ? (
              <ProviderInstanceIcon
                iconUrl={option.providerIconUrl}
                provider={option.providerDriver}
                displayName={badge.displayName}
                accentColor={badge.accentColor}
                showBadge
                surfaceColor={tokens.tint}
                size={18}
              />
            ) : (
              <ProviderIcon
                iconUrl={option.providerIconUrl}
                provider={option.providerDriver}
                size={18}
              />
            )}
          </View>
          <View style={styles.rowBody}>
            <Text
              numberOfLines={1}
              className="text-sm font-t3-medium"
              style={{ color: active ? tokens.accentText : fg }}
            >
              {option.label}
            </Text>
            {option.subtitle || option.isDefault ? (
              <Text numberOfLines={1} className="text-xs" style={{ color: muted }}>
                {[option.isDefault ? "Default" : null, option.subtitle || null]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            ) : null}
          </View>
          {active ? (
            <SymbolView
              name="checkmark"
              size={14}
              tintColor={tokens.accentText}
              type="monochrome"
            />
          ) : null}
        </Pressable>
        <Pressable
          testID={`z0-model-star-${keyPrefix}${option.key}`}
          accessibilityRole="button"
          accessibilityLabel={starred ? "Remove favorite" : "Add favorite"}
          accessibilityState={{ selected: starred }}
          hitSlop={4}
          onPress={() => {
            z0Haptics.tick();
            toggleZ0FavoriteModel(favoriteKey(option.selection));
          }}
          style={styles.star}
        >
          <Text style={{ color: starred ? tokens.accentText : muted, fontSize: 20 }}>
            {starred ? "★" : "☆"}
          </Text>
        </Pressable>
      </View>
    );
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel={gt`Dismiss model picker`}
          style={styles.scrim}
          onPress={onClose}
        />
        <View
          testID="z0-model-picker-sheet"
          style={[
            styles.sheet,
            glassSurfaceStyle(mode, 0.94),
            { paddingBottom: Math.max(insets.bottom, 16) + 8 },
          ]}
        >
          <View style={styles.handleWrap}>
            <View style={[styles.handle, { backgroundColor: tintRgba(tokens.ink, 0.3) }]} />
          </View>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text className="text-base font-t3-semibold" style={{ color: fg }}>
                {gt`Harness & Model`}
              </Text>
              <Text className="text-xs" style={{ color: muted }}>
                {targetLabel}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close model picker`}
              onPress={onClose}
              style={({ pressed }) => [styles.closeBtn, { opacity: pressed ? 0.65 : 1 }]}
            >
              <SymbolView name="xmark" size={16} tintColor={muted} type="monochrome" />
            </Pressable>
          </View>

          <TextInput
            testID="z0-model-search"
            value={query}
            onChangeText={setQuery}
            placeholder="Search models"
            placeholderTextColor={muted}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            clearButtonMode="while-editing"
            accessibilityLabel="Search models"
            style={[
              styles.search,
              { color: fg, borderColor: border, backgroundColor: tintRgba("#000000", 0.28) },
            ]}
          />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.chipScroll}
            contentContainerStyle={styles.chips}
            keyboardShouldPersistTaps="handled"
          >
            {MODEL_FAMILY_CHIPS.map((chip) => {
              const on = family === chip.id;
              return (
                <Pressable
                  key={chip.id}
                  testID={`z0-model-chip-${chip.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => {
                    z0Haptics.tick();
                    setFamily(chip.id);
                  }}
                  style={[
                    styles.chip,
                    { borderColor: on ? tokens.accent : border },
                    on && { backgroundColor: tokens.accent },
                  ]}
                >
                  <Text
                    className="text-xs font-t3-semibold"
                    style={{ color: on ? tokens.onAccent : fg }}
                  >
                    {chip.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <ScrollView
            showsVerticalScrollIndicator={false}
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {groups.length === 0 ? (
              <Text className="py-8 text-center text-sm" style={{ color: muted }}>
                {searching
                  ? "No models match."
                  : gt`Connect an environment to choose a harness and model.`}
              </Text>
            ) : (
              <>
                {favoriteOptions.length > 0 ? (
                  <View style={styles.group}>
                    <Text
                      className="px-1 text-xs font-t3-semibold uppercase tracking-wide"
                      style={{ color: tokens.accentText }}
                    >
                      ★ Favorites
                    </Text>
                    <View style={[styles.groupCard, { borderColor: border }]}>
                      {favoriteOptions.map((option, idx) => renderRow(option, idx, "fav:"))}
                    </View>
                  </View>
                ) : null}
                {groups.map((group) => {
                  const expanded = isGroupExpanded({
                    providerKey: group.providerKey,
                    activeProviderKey,
                    toggled,
                    searching,
                  });
                  return (
                    <View key={group.providerKey} style={styles.group}>
                      <Pressable
                        testID={`z0-model-group-${group.providerKey}`}
                        accessibilityRole="button"
                        accessibilityState={{ expanded }}
                        onPress={() => {
                          z0Haptics.tick();
                          setToggled((prev) => {
                            const next = new Set(prev);
                            if (!next.delete(group.providerKey)) next.add(group.providerKey);
                            return next;
                          });
                        }}
                        style={styles.groupHeader}
                      >
                        <Text
                          className="px-1 text-xs font-t3-semibold uppercase tracking-wide"
                          style={{ color: muted }}
                        >
                          {group.providerLabel} · {group.models.length}
                        </Text>
                        <SymbolView
                          name={expanded ? "chevron.up" : "chevron.down"}
                          size={12}
                          tintColor={muted}
                          type="monochrome"
                        />
                      </Pressable>
                      {expanded ? (
                        <View style={[styles.groupCard, { borderColor: border }]}>
                          {group.models.map((option, idx) => renderRow(option, idx, ""))}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.5)" },
  sheet: {
    maxHeight: "80%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 16,
  },
  handleWrap: { alignItems: "center", paddingTop: 10, paddingBottom: 6 },
  handle: { width: 36, height: 4, borderRadius: 2 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 6,
  },
  headerText: { flex: 1, gap: 2 },
  closeBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  search: {
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 15,
  },
  chipScroll: { flexGrow: 0, marginTop: 10 },
  chips: { gap: 8, paddingBottom: 10 },
  chip: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: { flexGrow: 0 },
  scrollContent: { gap: 12, paddingBottom: 8 },
  group: { gap: 6 },
  groupHeader: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingRight: 8,
  },
  groupCard: { borderRadius: 16, borderWidth: 1, overflow: "hidden" },
  row: { minHeight: 52, flexDirection: "row", alignItems: "center" },
  rowMain: {
    flex: 1,
    minWidth: 0,
    paddingLeft: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  rowIcon: { width: 24, height: 24, alignItems: "center", justifyContent: "center" },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  star: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
});
