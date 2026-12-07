import type { ModelSelection } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { memo, useMemo } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { groupByProvider, type ModelOption } from "../../lib/modelOptions";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";

/**
 * Opaque Plane C thumb-zone sheet to inspect and switch the global default (or attached thread)
 * agent harness and model in one tap.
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
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";

  const sheetBg = flattenThemeColor(theme["--color-card-alt"], dark ? "#161816" : "#f7f6f2");
  const cardBg = flattenThemeColor(theme["--color-grouped-card"], dark ? "#1f221e" : "#ffffff");
  const primary = flattenThemeColor(theme["--color-primary"], sheetBg);
  const fg = theme["--color-foreground"];
  const muted = theme["--color-foreground-muted"];
  const border = themeColorWithAlpha(fg, dark ? 0.14 : 0.1);
  const checkInk = themeColorWithContrast(theme["--color-primary-foreground"], primary, 4.5);

  const groups = useMemo(
    () => groupByProvider(options.filter((option) => !option.isHidden)),
    [options],
  );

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
            {
              backgroundColor: sheetBg,
              borderColor: border,
              paddingBottom: Math.max(insets.bottom, 16) + 8,
            },
          ]}
        >
          <View style={styles.handleWrap}>
            <View style={[styles.handle, { backgroundColor: themeColorWithAlpha(fg, 0.22) }]} />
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

          <ScrollView
            showsVerticalScrollIndicator={false}
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
          >
            {groups.length === 0 ? (
              <Text className="py-8 text-center text-sm" style={{ color: muted }}>
                {gt`Connect an environment to choose a harness and model.`}
              </Text>
            ) : (
              groups.map((group) => (
                <View key={group.providerKey} style={styles.group}>
                  <Text
                    className="px-1 text-xs font-t3-semibold uppercase tracking-wide"
                    style={{ color: muted }}
                  >
                    {group.providerLabel}
                  </Text>
                  <View
                    style={[styles.groupCard, { backgroundColor: cardBg, borderColor: border }]}
                  >
                    {group.models.map((option, idx) => {
                      const active =
                        selected !== null &&
                        option.selection.instanceId === selected.instanceId &&
                        option.selection.model === selected.model;
                      const badge = option.providerBadge;
                      return (
                        <Pressable
                          key={option.key}
                          testID={`z0-model-option-${option.key}`}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active, disabled: option.isUnavailable }}
                          disabled={option.isUnavailable}
                          onPress={() => {
                            z0Haptics.tick();
                            onSelect(option);
                            onClose();
                          }}
                          style={({ pressed }) => [
                            styles.row,
                            idx > 0 && {
                              borderTopWidth: StyleSheet.hairlineWidth,
                              borderTopColor: border,
                            },
                            { opacity: option.isUnavailable ? 0.42 : pressed ? 0.76 : 1 },
                          ]}
                        >
                          <View style={styles.rowIcon}>
                            {badge?.showBadge ? (
                              <ProviderInstanceIcon
                                iconUrl={option.providerIconUrl}
                                provider={option.providerDriver}
                                displayName={badge.displayName}
                                accentColor={badge.accentColor}
                                showBadge
                                surfaceColor={cardBg}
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
                              style={{ color: fg }}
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
                            <View style={[styles.activeBadge, { backgroundColor: primary }]}>
                              <SymbolView
                                name="checkmark"
                                size={12}
                                tintColor={checkInk}
                                type="monochrome"
                              />
                            </View>
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ))
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
  },
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  sheet: {
    maxHeight: "74%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 16,
  },
  handleWrap: {
    alignItems: "center",
    paddingTop: 10,
    paddingBottom: 6,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 10,
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  closeBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: {
    flexGrow: 0,
  },
  scrollContent: {
    gap: 14,
    paddingBottom: 8,
  },
  group: {
    gap: 6,
  },
  groupCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
  },
  row: {
    minHeight: 50,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  rowIcon: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  activeBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
});
