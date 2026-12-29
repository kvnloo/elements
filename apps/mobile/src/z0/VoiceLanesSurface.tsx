import { useEffect, useRef } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";

import { webViewDecelerationRate } from "../lib/webViewDecelerationRate";
import {
  lanesHtml,
  lanesInjection,
  lanesMessage,
  type LanesSurfaceProps,
} from "./voice-lanes-host";

const ORB_SIZE = 240;

/** Sandboxed local WebView rendering the kvnloo/lanes-kit orb visualizer with zero network egress. */
export function VoiceLanesSurface({ orb, theme, reduce, frame, onFailure }: LanesSurfaceProps) {
  const webRef = useRef<WebView<object>>(null);
  const loaded = useRef(false);
  const latestFrame = useRef(frame);
  const lastInjected = useRef<string | null>(null);
  const html = lanesHtml(orb, theme, reduce);
  const source = { html, baseUrl: "about:blank" };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes live voice and lane frames into the mounted WebView visualizer.
  useEffect(() => {
    latestFrame.current = frame;
    if (!loaded.current) return;
    const script = lanesInjection(lanesMessage(frame));
    if (script === lastInjected.current) return;
    lastInjected.current = script;
    webRef.current?.injectJavaScript(script);
  }, [frame]);

  return (
    <View
      pointerEvents="none"
      style={{
        width: ORB_SIZE,
        height: ORB_SIZE,
      }}
    >
      <WebView<object>
        ref={webRef}
        source={source}
        originWhitelist={["about:blank"]}
        javaScriptEnabled
        androidLayerType="hardware"
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        decelerationRate={webViewDecelerationRate}
        style={{ width: ORB_SIZE, height: ORB_SIZE, backgroundColor: "transparent" }}
        onLoadEnd={() => {
          loaded.current = true;
          const script = lanesInjection(lanesMessage(latestFrame.current));
          lastInjected.current = script;
          webRef.current?.injectJavaScript(script);
        }}
        onError={onFailure}
        onHttpError={onFailure}
        onContentProcessDidTerminate={onFailure}
        onRenderProcessGone={onFailure}
      />
    </View>
  );
}
