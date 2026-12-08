import { FadeInDown, FadeOutDown, ReduceMotion } from "react-native-reanimated";

export const ATTACHED_BAR_ENTERING = FadeInDown.duration(140).reduceMotion(ReduceMotion.System);
export const ATTACHED_BAR_EXITING = FadeOutDown.duration(110).reduceMotion(ReduceMotion.System);
