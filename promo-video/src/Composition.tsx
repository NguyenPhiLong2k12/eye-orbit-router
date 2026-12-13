import React from "react";
import {
  Audio,
  CalculateMetadataFunction,
  Composition,
  interpolate,
  staticFile,
  useCurrentFrame,
} from "remotion";

type Props = {};
const FPS = 30;
const DURATION = 28 * FPS;

const calculateMetadata: CalculateMetadataFunction<Props> = () => ({
  durationInFrames: DURATION,
  fps: FPS,
  width: 1080,
  height: 1920,
});

export const MyComposition = () => (
  <Composition
    id="EyeOrbitPromo"
    component={MyComponent}
    durationInFrames={DURATION}
    fps={FPS}
    width={1080}
    height={1920}
    calculateMetadata={calculateMetadata}
  />
);

const clamp = { extrapolateLeft: "clamp" as const, extrapolateRight: "clamp" as const };

const EyeMark: React.FC<{ size?: number }> = ({ size = 126 }) => (
  <svg width={size} height={size * 0.62} viewBox="0 0 180 112" fill="none">
    <path d="M7 56C31 26 58 11 90 11s59 15 83 45c-24 30-51 45-83 45S31 86 7 56Z" stroke="#54BCEB" strokeWidth="3" />
    <path d="M19 56c21-21 44-32 71-32s50 11 71 32c-21 21-44 32-71 32S40 77 19 56Z" stroke="#236BAA" strokeWidth="2" />
    <circle cx="90" cy="56" r="27" fill="#0C2743" stroke="#79D7F2" strokeWidth="2.5" />
    <circle cx="90" cy="56" r="18" fill="#1377B7" />
    <circle cx="90" cy="56" r="10" fill="#07111F" />
    <circle cx="95" cy="50" r="4" fill="#D9FAFF" />
    <path d="M10 56h26M144 56h26" stroke="#358ED0" strokeWidth="1.2" opacity=".65" />
  </svg>
);

const Dot: React.FC<{ color?: string }> = ({ color = "#65E3B2" }) => (
  <span style={{ width: 8, height: 8, flex: "none", borderRadius: 9, background: color, boxShadow: `0 0 12px ${color}66` }} />
);

const ProviderMark: React.FC<{ color: string; children: React.ReactNode }> = ({ color, children }) => (
  <span style={{ width: 36, height: 36, flex: "none", borderRadius: 11, display: "grid", placeItems: "center", background: `${color}1D`, color, fontSize: 17, fontWeight: 800 }}>{children}</span>
);

const Sidebar: React.FC<{ active: "new" | "accounts" }> = ({ active }) => (
  <div style={{ width: 224, flex: "none", padding: "22px 14px", background: "#090F19", borderRight: "1px solid #202C3D", color: "#A7B7CA", display: "flex", flexDirection: "column", fontFamily: "Inter, -apple-system, BlinkMacSystemFont, sans-serif" }}>
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "0 9px 24px", color: "#F3F7FC", fontSize: 16, fontWeight: 700, letterSpacing: "-.35px" }}><EyeMark size={31} /> EYE Orbit</div>
    <div style={{ display: "grid", gap: 7 }}>
      <NavItem selected={active === "new"} icon="＋" label="New chat" />
      <NavItem selected={active === "accounts"} icon="◎" label="Accounts" />
      <NavItem icon="▦" label="Projects" />
      <NavItem icon="◷" label="Recent chats" />
    </div>
    <div style={{ marginTop: 27, padding: "0 10px 9px", color: "#68798F", fontSize: 10, letterSpacing: 1.7, fontWeight: 800 }}>WORKSPACE</div>
    <div style={{ height: 1, background: "#1C2839", margin: "0 8px 13px" }} />
    <div style={{ marginTop: "auto", borderTop: "1px solid #1C2839", padding: "18px 8px 0", display: "flex", gap: 10, alignItems: "center" }}>
      <span style={{ width: 34, height: 34, borderRadius: 20, display: "grid", placeItems: "center", color: "white", background: "linear-gradient(135deg,#397cf2,#50c4dc)", fontSize: 12, fontWeight: 700 }}>PL</span>
      <div><div style={{ color: "#E8EFF8", fontSize: 12, fontWeight: 600 }}>Phi Long</div><div style={{ marginTop: 3, color: "#8292A8", fontSize: 10 }}>Personal workspace</div></div>
    </div>
  </div>
);

const NavItem: React.FC<{ icon: string; label: string; selected?: boolean }> = ({ icon, label, selected = false }) => (
  <div style={{ height: 43, borderRadius: 9, display: "flex", alignItems: "center", gap: 11, padding: "0 12px", background: selected ? "#14243A" : "transparent", color: selected ? "#D7EAFE" : "#91A2B8", boxShadow: selected ? "inset 0 0 0 1px #203E60" : "none", fontSize: 12, fontWeight: selected ? 600 : 500 }}>
    <span style={{ width: 18, textAlign: "center", fontSize: 17, color: selected ? "#75BCEB" : "#8092AA" }}>{icon}</span>{label}
  </div>
);

const Window: React.FC<{ mode: "new" | "chat" | "accounts"; typed: string; replyOpacity: number }> = ({ mode, typed, replyOpacity }) => (
  <div style={{ width: 944, height: 622, borderRadius: 18, overflow: "hidden", border: "1px solid #34445A", background: "#0D1521", boxShadow: "0 34px 100px #0009, 0 0 0 1px #ffffff08", display: "flex", fontFamily: "Inter, -apple-system, BlinkMacSystemFont, sans-serif" }}>
    <Sidebar active={mode === "accounts" ? "accounts" : "new"} />
    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", background: "#0B121D" }}>
      <div style={{ height: 48, borderBottom: "1px solid #1E2B3C", display: "flex", alignItems: "center", padding: "0 19px", color: "#8192A8", fontSize: 11 }}>
        <span style={{ color: "#DDE7F4" }}>{mode === "accounts" ? "Accounts" : mode === "chat" ? "New chat" : "New chat"}</span>
        <span style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "center", color: "#73D6B3", fontSize: 9, fontWeight: 800, letterSpacing: 1 }}>● ROUTER READY</span>
      </div>
      {mode === "new" && <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", paddingBottom: 28 }}>
        <div style={{ marginBottom: 22, filter: "drop-shadow(0 0 28px #1D8BCF55)" }}><EyeMark size={170} /></div>
        <div style={{ fontSize: 33, fontWeight: 700, color: "#EEF5FD", letterSpacing: -1.3 }}>EYE Orbit <span style={{ color: "#559CDD", fontWeight: 500 }}>· LLM router</span></div>
        <div style={{ marginTop: 12, color: "#91A3B9", fontSize: 13 }}>Một yêu cầu. AI phù hợp nhất. Một nơi làm việc.</div>
        <Composer text="Hỏi bất cứ điều gì hoặc bắt đầu một dự án…" />
      </div>}
      {mode === "chat" && <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: "28px 36px 22px", overflow: "hidden" }}>
        <div style={{ alignSelf: "flex-end", maxWidth: 550, minHeight: 62, border: "1px solid #273B56", borderRadius: "14px 14px 3px 14px", background: "#14243A", color: "#E6EEF8", padding: "17px 19px", fontSize: 14, lineHeight: 1.45 }}>
          {typed}<span style={{ opacity: typed.length % 2 ? 1 : 0, color: "#6EC8F1" }}>▍</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 11, marginTop: 25, marginBottom: 13, color: "#C9D7E8", fontSize: 12, fontWeight: 650 }}><EyeMark size={30} /> Gemini CLI <span style={{ marginLeft: "auto", color: "#70849D", fontSize: 10, fontWeight: 500 }}>Selected automatically</span></div>
        <div style={{ opacity: replyOpacity, color: "#D7E1ED", fontSize: 14, lineHeight: 1.7, maxWidth: 610 }}>
          EYE Orbit là một <b style={{ color: "#F4F7FB" }}>LLM router</b> kết nối <b>GPT</b>, <b>Claude</b>, <b>Groq</b> và <b>Gemini</b>.<br />
          Router phân tích yêu cầu rồi chuyển từng việc đến AI phù hợp — ngay trong cùng một workspace.
          <div style={{ display: "flex", gap: 8, marginTop: 17 }}><Tag>Code</Tag><Tag>Giao diện</Tag><Tag>Tóm tắt dự án</Tag></div>
        </div>
        <div style={{ marginTop: "auto", border: "1px solid #273950", borderRadius: 12, background: "#101B29", height: 65, display: "flex", alignItems: "center", padding: "0 16px", color: "#71839A", fontSize: 12 }}><span>Message EYE Orbit…</span><span style={{ marginLeft: "auto", width: 32, height: 32, borderRadius: 8, background: "#286BE7", color: "white", display: "grid", placeItems: "center", fontSize: 18 }}>↑</span></div>
      </div>}
      {mode === "accounts" && <div style={{ padding: "23px 28px", flex: 1 }}>
        <div style={{ fontSize: 19, fontWeight: 650, color: "#EEF4FA" }}>Your AI accounts</div>
        <div style={{ marginTop: 7, marginBottom: 20, color: "#8798AE", fontSize: 11 }}>Connect once. Choose which accounts the router can use.</div>
        <div style={{ display: "grid", gap: 9 }}>
          <AccountRow vendor="Claude Code" sub="Anthropic · Local CLI" mark="C" color="#FFAC7B" />
          <AccountRow vendor="Codex CLI" sub="OpenAI · Local CLI" mark="✳" color="#79D9BA" />
          <AccountRow vendor="Gemini CLI" sub="Google · Local CLI" mark="✦" color="#83B7FF" selected />
          <AccountRow vendor="Groq" sub="Groq · API connected" mark="G" color="#E5A3FC" />
        </div>
        <div style={{ marginTop: 18, height: 44, borderRadius: 9, background: "#12263A", border: "1px solid #234765", color: "#9CCEF3", display: "flex", alignItems: "center", padding: "0 13px", fontSize: 11 }}>＋ Add account <span style={{ marginLeft: "auto", color: "#8296AD" }}>Local tools and API connections</span></div>
      </div>}
    </div>
  </div>
);

const Composer: React.FC<{ text: string }> = ({ text }) => (
  <div style={{ width: 565, height: 58, marginTop: 34, border: "1px solid #293C55", borderRadius: 12, background: "#101A28", display: "flex", alignItems: "center", padding: "0 16px", color: "#8293AA", fontSize: 12 }}><span>{text}</span><span style={{ marginLeft: "auto", width: 31, height: 31, borderRadius: 8, background: "#286BE7", display: "grid", placeItems: "center", color: "#FFF", fontSize: 17 }}>↑</span></div>
);

const Tag: React.FC<{ children: React.ReactNode }> = ({ children }) => <span style={{ borderRadius: 7, border: "1px solid #273A50", background: "#111D2B", padding: "5px 9px", color: "#94A8BF", fontSize: 9 }}>{children}</span>;

const AccountRow: React.FC<{ vendor: string; sub: string; mark: string; color: string; selected?: boolean }> = ({ vendor, sub, mark, color, selected = false }) => (
  <div style={{ height: 65, borderRadius: 10, border: "1px solid #25354A", background: "#101A27", display: "flex", alignItems: "center", gap: 13, padding: "0 13px" }}>
    <ProviderMark color={color}>{mark}</ProviderMark>
    <div style={{ flex: 1 }}><div style={{ color: "#E4ECF5", fontSize: 12, fontWeight: 600 }}>{vendor}</div><div style={{ marginTop: 4, color: "#8192A8", fontSize: 10 }}>{sub}</div></div>
    <div style={{ display: "flex", alignItems: "center", gap: 7, color: "#8DA0B8", fontSize: 10 }}><Dot /> Ready</div>
    <span style={{ width: 18, height: 18, borderRadius: 5, border: selected ? "1px solid #549FF1" : "1px solid #44556B", background: selected ? "#3478D0" : "transparent", color: "#FFF", display: "grid", placeItems: "center", fontSize: 12 }}>{selected ? "✓" : ""}</span>
  </div>
);

const Cursor: React.FC<{ x: number; y: number; click: boolean }> = ({ x, y, click }) => (
  <div style={{ position: "absolute", left: x, top: y, zIndex: 20, transform: "translate(-3px,-3px)", filter: "drop-shadow(0 3px 5px #000A)" }}>
    {click && <span style={{ position: "absolute", left: -10, top: -9, width: 28, height: 28, border: "2px solid #8ED8FF", borderRadius: 30, opacity: .8 }} />}
    <svg width="31" height="39" viewBox="0 0 31 39"><path d="M3 2 3 29 10 22 15 35 20 33 15 20 26 20Z" fill="#FAFCFF" stroke="#111923" strokeWidth="2" strokeLinejoin="round" /></svg>
  </div>
);

export const MyComponent: React.FC<Props> = () => {
  const frame = useCurrentFrame();
  const opening = frame < 120;
  const chat = frame >= 120 && frame < 450;
  const mode = opening ? "new" : chat ? "chat" : "accounts";
  const typedStart = 151;
  const prompt = "Hãy cho tôi biết EYE Orbit có những gì";
  const typedCount = Math.floor(interpolate(frame, [typedStart, typedStart + 48], [0, prompt.length], clamp));
  const typed = opening ? "" : prompt.slice(0, typedCount);
  const replyOpacity = interpolate(frame, [211, 228, 254], [0, 0.45, 1], clamp);
  const windowScale = interpolate(frame, [0, 112, 140, 424, 450, 640, 660], [0.92, 0.92, 1.03, 1.03, 0.99, 0.99, 0.92], clamp);
  const windowY = interpolate(frame, [0, 450, 660], [645, 610, 675], clamp);
  const windowOpacity = interpolate(frame, [0, 8, 650, 670], [0, 1, 1, 0], clamp);
  const heroOpacity = interpolate(frame, [0, 8, 112, 132, 645, 675], [1, 1, 1, 0, 0, 0], clamp);
  const outroOpacity = interpolate(frame, [642, 672, 700], [0, 0.4, 1], clamp);
  const beatPulse = Math.max(0, 1 - ((frame % 15) / 15));
  const cursorX = interpolate(frame, [130, 140, 185, 198, 425, 443], [590, 506, 940, 964, 920, 164], clamp);
  const cursorY = interpolate(frame, [130, 140, 185, 198, 425, 443], [1145, 1145, 1147, 1147, 1135, 703], clamp);
  const cursorVisible = frame >= 130 && frame < 466;
  const click = (frame >= 137 && frame < 150) || (frame >= 201 && frame < 213) || (frame >= 439 && frame < 454);

  return <div style={{ width: 1080, height: 1920, position: "relative", overflow: "hidden", background: "#070D16", color: "#F4F7FB", fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif" }}>
    <Audio src={staticFile("revenge-style-demo.wav")} volume={0.88} />
    <div style={{ position: "absolute", inset: 0, background: "radial-gradient(ellipse at 50% 42%, #112944 0%, #0A1422 35%, #070D16 74%)" }} />
    <div style={{ position: "absolute", inset: 0, opacity: .12, backgroundImage: "radial-gradient(#91C8F0 0.8px, transparent 0.8px)", backgroundSize: "29px 29px", maskImage: "linear-gradient(transparent,black 25%,black 75%,transparent)" }} />
    <div style={{ position: "absolute", width: 720, height: 720, top: 455, left: 180, borderRadius: 500, background: `radial-gradient(circle,#1877BA${Math.round(beatPulse * 12 + 7).toString(16)} 0%,transparent 68%)`, filter: "blur(22px)" }} />

    {/* Opening brand beat */}
    <div style={{ position: "absolute", inset: 0, opacity: heroOpacity }}>
      <div style={{ position: "absolute", top: 196, left: 0, right: 0, textAlign: "center", color: "#6E8CA8", fontSize: 12, letterSpacing: 5, fontWeight: 700 }}>ONE WORKSPACE. EVERY MODEL.</div>
      <div style={{ position: "absolute", top: 244, left: 0, right: 0, display: "flex", justifyContent: "center", filter: `drop-shadow(0 0 ${24 + beatPulse * 22}px #3598D9AA)`, transform: `scale(${1 + beatPulse * .04})` }}><EyeMark size={232} /></div>
      <div style={{ position: "absolute", top: 397, left: 0, right: 0, textAlign: "center", fontSize: 49, fontWeight: 750, letterSpacing: -1.9, color: "#EAF4FF" }}>EYE Orbit <span style={{ color: "#397FC1", fontWeight: 550 }}>· LLM router</span></div>
      <div style={{ position: "absolute", top: 463, left: 0, right: 0, textAlign: "center", fontSize: 14, color: "#90A8C2", letterSpacing: 1.1 }}>ONE PROMPT. THE RIGHT AI. ALL IN ORBIT.</div>
    </div>

    {/* Desktop interface */}
    <div style={{ position: "absolute", top: windowY, left: 68, width: 944, height: 622, transform: `scale(${windowScale})`, transformOrigin: "center top", opacity: windowOpacity, borderRadius: 18 }}>
      <Window mode={mode} typed={typed} replyOpacity={replyOpacity} />
    </div>

    <div style={{ position: "absolute", left: 54, right: 54, bottom: 70, height: 2, opacity: interpolate(frame, [0, 10, 660, 690], [0, .58, .58, 0], clamp), background: "#25394D" }}>
      <div style={{ height: 2, width: `${Math.max(3, (frame / DURATION) * 100)}%`, background: "#4DA4E8", boxShadow: "0 0 11px #4DA4E8" }} />
    </div>

    {cursorVisible && <Cursor x={cursorX} y={cursorY} click={click} />}

    {/* Outro: focus falls away, brand and public repo remain sharp */}
    <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", opacity: outroOpacity, background: "#070D16" }}>
      <div style={{ position: "absolute", inset: 0, opacity: .18, filter: "blur(14px)", transform: "scale(1.05)" }}><Window mode="accounts" typed="" replyOpacity={1} /></div>
      <div style={{ position: "absolute", inset: 0, background: "radial-gradient(ellipse at center,#0E1C2D55, #070D16 55%)" }} />
      <div style={{ position: "relative", zIndex: 2, display: "flex", flexDirection: "column", alignItems: "center", marginTop: -25 }}>
        <div style={{ filter: "drop-shadow(0 0 48px #287FBECC)", marginBottom: 29, transform: `scale(${1 + beatPulse * .025})` }}><EyeMark size={218} /></div>
        <div style={{ fontSize: 74, lineHeight: 1, fontWeight: 760, letterSpacing: -3.1, color: "#F0F6FD" }}>EYE <span style={{ color: "#58A7DF" }}>Orbit</span></div>
        <div style={{ marginTop: 17, color: "#8DA5BE", fontSize: 14, letterSpacing: 3 }}>ONE ROUTER. EVERY AI.</div>
        <div style={{ marginTop: 54, minHeight: 72, display: "flex", alignItems: "center", gap: 16, border: "1px solid #4B8CC1", borderRadius: 15, background: "linear-gradient(115deg,#132B41,#102031)", padding: "0 26px", boxShadow: "0 12px 50px #174C7955, inset 0 0 0 1px #9BD8FF14" }}>
          <span style={{ width: 38, height: 38, borderRadius: 11, background: "#E9F5FF", color: "#0A1825", display: "grid", placeItems: "center", fontWeight: 900, fontSize: 15 }}>GH</span>
          <span style={{ fontSize: 18, color: "#EAF5FF", letterSpacing: .15, fontWeight: 650 }}>github.com/NguyenPhiLong2k12/eye-orbit-router</span>
          <span style={{ marginLeft: 4, color: "#7EC8F4", fontSize: 21 }}>↗</span>
        </div>
      </div>
    </div>
  </div>;
};
