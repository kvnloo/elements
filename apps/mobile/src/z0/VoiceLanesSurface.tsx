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
  const html = lanesHtml(orb, theme, reduce);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes live voice and lane frames into the mounted WebView visualizer.
  useEffect(() => {
    latestFrame.current = frame;
    if (!loaded.current) return;
    webRef.current?.injectJavaScript(lanesInjection(lanesMessage(frame)));
  }, [frame]);

  return (
    <View
      pointerEvents="none"
      style={{
        width: ORB_SIZE,
        height: ORB_SIZE,
        borderRadius: ORB_SIZE / 2,
        overflow: "hidden",
      }}
    >
      <WebView<object>
        ref={webRef}
        source={{ html, baseUrl: "about:blank" }}
        originWhitelist={["about:blank"]}
        javaScriptEnabled
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        decelerationRate={webViewDecelerationRate}
        style={{ width: ORB_SIZE, height: ORB_SIZE, backgroundColor: "transparent" }}
        onLoadEnd={() => {
          loaded.current = true;
          webRef.current?.injectJavaScript(lanesInjection(lanesMessage(latestFrame.current)));
        }}
        onError={onFailure}
        onHttpError={onFailure}
        onContentProcessDidTerminate={onFailure}
        onRenderProcessGone={onFailure}
      />
    </View>
  );
}
