/* oxlint-disable t3code/no-untranslated-copy -- fork-owned OpenUI ephemeral-cards surface (PR #81); written before these staging rules landed, English-only until it graduates. */
import { memo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { z } from "zod/v4";
import { APP_BRANDS } from "@t3tools/z0-openui/app-connectors";
import { avatarColor } from "@t3tools/z0-openui/openui-app-cards";

import { MIN_TOUCH, legibleBadge } from "./appCardInk";
import { T, AppCard, BrandTile, PillButton, Footer, useCardTheme } from "./appCardParts";
import type { mailListProps } from "./appCardProps";

/** Gmail's list: avatars, bold unread rows, read rows on the tinted surface, attachment chips. */
export const MailListCard = memo(function MailListCard({
  props,
}: {
  props: z.infer<typeof mailListProps>;
}) {
  const brand = APP_BRANDS.gmail;
  const fileTag = legibleBadge(brand.color);
  const theme = useCardTheme("gmail");
  const [open, setOpen] = useState<number | null>(null);
  return (
    <AppCard theme={theme} label={`Gmail results for ${props.query}`}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 12 }}>
        <BrandTile brand={brand} />
        <View
          style={{
            flex: 1,
            height: 40,
            borderRadius: 999,
            paddingHorizontal: 16,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            backgroundColor: theme.surfaceAlt,
          }}
        >
          <T theme={theme} size={14} lines={1} style={{ flex: 1 }}>
            {props.query}
          </T>
          <T theme={theme} size={12} color={theme.muted}>
            {`${props.messages.length} result${props.messages.length === 1 ? "" : "s"}`}
          </T>
        </View>
      </View>
      {props.messages.length === 0 ? (
        <T
          theme={theme}
          size={14}
          color={theme.muted}
          style={{ paddingHorizontal: 16, paddingBottom: 12 }}
        >
          No messages matched.
        </T>
      ) : null}
      {props.messages.map((message, index) => {
        const isOpen = open === index;
        const weight = message.unread ? "bold" : "regular";
        const avatar = legibleBadge(avatarColor(message.from));
        const ink = isOpen ? theme.onContainer : theme.onSurface;
        return (
          <Pressable
            key={`${message.from}\u0000${message.subject}\u0000${message.time}`}
            accessibilityRole="button"
            accessibilityState={{ expanded: isOpen }}
            accessibilityLabel={`${message.unread ? "Unread, " : ""}${message.from}: ${message.subject}, ${message.time}`}
            onPress={() => setOpen(isOpen ? null : index)}
            style={{
              minHeight: MIN_TOUCH,
              flexDirection: "row",
              gap: 12,
              paddingHorizontal: 14,
              paddingVertical: 10,
              borderTopWidth: 1,
              borderTopColor: theme.outline,
              backgroundColor: isOpen
                ? theme.container
                : message.unread
                  ? theme.surface
                  : theme.surfaceAlt,
            }}
          >
            <View
              style={{
                width: 32,
                height: 32,
                borderRadius: 16,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: avatar.fill,
              }}
            >
              <Text style={{ color: avatar.ink, fontSize: 14, fontWeight: "500" }}>
                {message.from.trim().charAt(0).toUpperCase() || "?"}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <T
                  theme={theme}
                  weight={weight}
                  size={14}
                  color={ink}
                  lines={1}
                  style={{ flex: 1 }}
                >
                  {message.from}
                </T>
                <T theme={theme} weight={weight} size={12} color={ink}>
                  {message.time}
                </T>
              </View>
              <T theme={theme} weight={weight} size={14} color={ink} lines={1}>
                {message.subject}
              </T>
              <T
                theme={theme}
                size={13}
                color={isOpen ? ink : theme.muted}
                lines={isOpen ? undefined : 1}
              >
                {message.snippet}
              </T>
              {message.attachment ? (
                <View
                  style={{
                    alignSelf: "flex-start",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    marginTop: 6,
                    height: 32,
                    paddingLeft: 8,
                    paddingRight: 12,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: theme.outline,
                    backgroundColor: theme.surface,
                  }}
                >
                  <Text
                    style={{
                      color: fileTag.ink,
                      backgroundColor: fileTag.fill,
                      fontSize: 8,
                      fontWeight: "700",
                      paddingHorizontal: 4,
                      borderRadius: 2,
                    }}
                  >
                    {message.attachment.split(".").pop()?.toUpperCase().slice(0, 4) ?? "FILE"}
                  </Text>
                  <T theme={theme} size={13} lines={1}>
                    {message.attachment}
                  </T>
                </View>
              ) : null}
            </View>
          </Pressable>
        );
      })}
      <Footer theme={theme}>
        <PillButton
          theme={theme}
          label="Open in Gmail"
          tone="container"
          url={`https://mail.google.com/mail/u/0/#search/${encodeURIComponent(props.query)}`}
        />
      </Footer>
    </AppCard>
  );
});
