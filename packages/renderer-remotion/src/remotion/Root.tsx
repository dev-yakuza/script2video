import type { TimelineSubtitle } from '@script2video/core';
import type React from 'react';
import {
  AbsoluteFill,
  Composition,
  Img,
  interpolate,
  Sequence,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
  type CalculateMetadataFunction,
} from 'remotion';
import { AreaContext } from './area';
import { customFont, fontFor, withFallback } from './fonts';
import {
  assignSides,
  dialogueGeometry,
  dialogueShape,
  FADE_FRAMES,
  maxGroup,
  type DialogueShape,
} from '../shared';
import { CastStrip, CharacterStage } from './Dialogue';
import { ImageVisual } from './ImageVisual';
import { InfographicChart, isInfographicChart, StatVisual, StepsVisual } from './infographics';
import { compose, itemEnter, MotionContext } from './motion';
import { planScene, videoMode, type ItemPlan } from '../motion-timing';
import { measureSubtitles, type ProbeItem, type ProbeResult } from './probe';
import { ThemeContext, resolveTheme, useTheme } from './theme';
import { dims, type SceneProps } from './types';
import {
  BulletsVisual,
  ChartVisual,
  CodeVisual,
  CompareVisual,
  DiagramVisual,
  MarkdownVisual,
  SplitVisual,
  GalleryVisual,
  VideoVisual,
  DEFAULT_LOOK,
  QuoteVisual,
  SubtitleLookContext,
  Subtitles,
  type SubtitleLook,
  TableVisual,
  TitleVisual,
} from './visuals';
import { DiagramDraw, SvgVisual } from './draw';

/**
 * Dip to the background color over the first and last frames of a scene. Each scene is its own
 * chunk, so a transition that needs both scenes' pixels (crossfade, slide) is not used.
 */
const FadeEdges: React.FC<{ duration: number }> = ({ duration }) => {
  const frame = useCurrentFrame();
  const background = useTheme().background;
  const opacity = Math.max(
    interpolate(frame, [0, FADE_FRAMES], [1, 0], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    }),
    interpolate(frame, [duration - FADE_FRAMES, duration - 1], [0, 1], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    }),
  );
  return opacity > 0 ? <AbsoluteFill style={{ background, opacity }} /> : null;
};

/** Corner logo, a fixed fraction of the frame width, kept clear of the frame edge. */
const Logo: React.FC<NonNullable<SceneProps['logo']>> = ({ src, position, size, opacity }) => {
  const { width } = useVideoConfig();
  const [v, h] = position.split('-') as ['top' | 'bottom', 'left' | 'right'];
  const margin = Math.round(width * 0.025);
  return (
    <Img
      src={staticFile(src)}
      style={{
        position: 'absolute',
        [v]: margin,
        [h]: margin,
        width: width * size,
        height: 'auto',
        opacity,
      }}
    />
  );
};

/** Visuals whose one entrance Root draws on the whole layer (motion plan 3.4). */
const SINGLE_ITEM = new Set(['image', 'video', 'code', 'diagram']);

/**
 * One visual's layer: its own stacking context (gallery z-indexes stay inside), the entrance of
 * single-item visuals, and the handover to the next visual — kept under it until `until`, fading
 * out linearly from `shownFor` when `fadeOut` (motion plan 4.3).
 */
const Handover: React.FC<{
  shownFor: number;
  until: number;
  fadeOut: boolean;
  enter: ItemPlan | undefined;
  style: React.CSSProperties;
  children: React.ReactNode;
}> = ({ shownFor, until, fadeOut, enter, style, children }) => {
  const frame = useCurrentFrame();
  const out =
    fadeOut && until > shownFor
      ? interpolate(frame, [shownFor, until], [1, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        })
      : 1;
  const base: React.CSSProperties = { ...style, isolation: 'isolate', opacity: out };
  return <AbsoluteFill style={compose(base, itemEnter(enter, frame))}>{children}</AbsoluteFill>;
};

/** One scene, scene-local frames (frame 0 = scene start). */
const SceneComp: React.FC<SceneProps> = ({
  scene,
  lang,
  fps,
  aspect,
  subtitleMode,
  imageSizes,
  assetPaths,
  layout,
  cast,
  mouths,
  stage,
  idle,
  output,
  still,
  animation,
  subtitleStyle,
  transition,
  theme: themeProp,
  logo,
}) => {
  const theme = resolveTheme(themeProp);
  const fontFamily = fontFor(lang);
  const portrait = aspect === '9:16';
  // Subtitle metrics use portrait sizes for every frame narrower than 1500 px (9:16 and 1:1).
  const narrowFrame = aspect !== '16:9';
  const sides = assignSides(cast);
  const style = subtitleStyle ?? {};
  const g = dialogueGeometry({ ...dialogueShape(layout, cast), portrait: narrowFrame }, style);
  const look: SubtitleLook = {
    color: style.color ?? DEFAULT_LOOK.color,
    background: style.background ?? DEFAULT_LOOK.background,
    highlight: style.highlight ?? DEFAULT_LOOK.highlight,
    ...(style.font ? { fontFamily: withFallback(customFont(style.font).family, lang) } : {}),
  };
  const m = g.subtitle;
  // Space kept free of visuals: speakers and subtitles (dialogue), subtitles (portrait).
  const area =
    g.mode !== 'none' ? g.visual : { left: 0, right: 0, bottom: portrait ? m.bottom + 260 : 0 };
  const speakers =
    cast.length >= 2 && g.mode !== 'character'
      ? Object.fromEntries(cast.map((c) => [c.key, { name: c.name, color: c.color }]))
      : undefined;
  // Box size for one subtitle: the largest group on each side while it is shown, so the text
  // never rewraps mid-subtitle when a group steps in.
  const metricsFor = (s: TimelineSubtitle) =>
    dialogueGeometry(
      {
        mode: 'character',
        left: Math.max(stage.left.length ? 1 : 0, maxGroup(stage.left, s.startFrame, s.endFrame)),
        right: Math.max(
          stage.right.length ? 1 : 0,
          maxGroup(stage.right, s.startFrame, s.endFrame),
        ),
        portrait: narrowFrame,
      },
      style,
    ).subtitle;
  const sideOf =
    g.mode === 'character'
      ? Object.fromEntries([
          ...sides.left.map((c) => [c.key, 'left'] as const),
          ...sides.right.map((c) => [c.key, 'right'] as const),
        ])
      : undefined;
  // Visual i is shown from its start (the first one from frame 0) until the next visual starts
  // (motion plan 3.0: ends cut at later starts; segments of length 0 are not drawn). With
  // animation, a visual stays a little under the next one (crossfade, 4.3).
  const planned = planScene(scene, animation);
  const visuals = planned.segments.flatMap((s, i) => {
    const plan = planned.plans[i];
    const xf = planned.crossfades[i]!;
    return s.drawn && plan ? [{ ...s, i, plan, xf, cues: planned.cues[i]! }] : [];
  });

  return (
    <ThemeContext.Provider value={theme}>
      <AreaContext.Provider value={area}>
        <SubtitleLookContext.Provider value={look}>
          <AbsoluteFill style={{ background: theme.background }}>
            {visuals.map(({ visual, from, to, i, plan, xf, cues: segCues }) => (
              <Sequence
                key={i}
                from={from}
                durationInFrames={Math.max(1, xf.extendTo - from)}
                layout="none"
              >
                <MotionContext.Provider value={{ plan, animation }}>
                  <Handover
                    shownFor={to - from}
                    until={xf.extendTo - from}
                    fadeOut={xf.fadeOut}
                    enter={SINGLE_ITEM.has(visual.type) ? plan.items[0] : undefined}
                    style={
                      g.mode !== 'none' && visual.type !== 'image'
                        ? { ...area, width: 'auto', height: 'auto' }
                        : {}
                    }
                  >
                    {visual.type === 'title' ? (
                      <TitleVisual label={visual.label ?? ''} fontFamily={fontFamily} />
                    ) : visual.type === 'image' && visual.attrs.src ? (
                      <ImageVisual
                        src={assetPaths[visual.attrs.src] ?? visual.attrs.src}
                        size={imageSizes[visual.attrs.src] ?? [1920, 1080]}
                        cues={segCues}
                        area={area}
                        shows={Object.fromEntries(
                          segCues
                            .map((c) => c.attrs.show)
                            .filter((x): x is string => !!x && !!assetPaths[x])
                            .map((x) => [
                              x,
                              { src: assetPaths[x]!, size: imageSizes[x] ?? [1920, 1080] },
                            ]),
                        )}
                        duration={to - from}
                        kenBurns={visual.attrs.kenburns !== 'off'}
                        subtitle={m}
                      />
                    ) : visual.type === 'bullets' ? (
                      <BulletsVisual
                        items={visual.items ?? []}
                        cues={segCues}
                        fontFamily={fontFamily}
                      />
                    ) : visual.type === 'code' ? (
                      <CodeVisual code={visual.body ?? ''} cues={segCues} />
                    ) : visual.type === 'table' ? (
                      <TableVisual
                        rows={visual.rows ?? []}
                        cues={segCues}
                        fontFamily={fontFamily}
                      />
                    ) : visual.type === 'split' && visual.images?.[0] ? (
                      <SplitVisual
                        image={{
                          ...visual.images[0],
                          src: assetPaths[visual.images[0].src] ?? visual.images[0].src,
                        }}
                        md={visual.md ?? []}
                        cues={segCues}
                        imageRight={visual.attrs.side === 'right'}
                        fontFamily={fontFamily}
                      />
                    ) : visual.type === 'markdown' ? (
                      <MarkdownVisual md={visual.md ?? []} cues={segCues} fontFamily={fontFamily} />
                    ) : visual.type === 'diagram' && visual.attrs.appear === 'draw' ? (
                      <DiagramDraw
                        code={visual.body ?? ''}
                        cues={segCues}
                        fontFamily={fontFamily}
                      />
                    ) : visual.type === 'svg' && visual.svg ? (
                      <SvgVisual svg={visual.svg} cues={segCues} fontFamily={fontFamily} />
                    ) : visual.type === 'diagram' ? (
                      <DiagramVisual
                        code={visual.body ?? ''}
                        cues={segCues}
                        fontFamily={fontFamily}
                      />
                    ) : visual.type === 'compare' ? (
                      <CompareVisual
                        columns={visual.columns ?? []}
                        cues={segCues}
                        fontFamily={fontFamily}
                      />
                    ) : visual.type === 'gallery' ? (
                      <GalleryVisual
                        images={(visual.images ?? []).map((im) => ({
                          ...im,
                          src: assetPaths[im.src] ?? im.src,
                        }))}
                        cues={segCues}
                        fontFamily={fontFamily}
                      />
                    ) : visual.type === 'stat' ? (
                      <StatVisual
                        entries={visual.entries ?? []}
                        cues={segCues}
                        fontFamily={fontFamily}
                      />
                    ) : visual.type === 'steps' ? (
                      <StepsVisual
                        entries={visual.entries ?? []}
                        cues={segCues}
                        fontFamily={fontFamily}
                      />
                    ) : visual.type === 'chart' && isInfographicChart(visual.attrs.type) ? (
                      <InfographicChart
                        type={visual.attrs.type}
                        rows={visual.rows ?? []}
                        cues={segCues}
                        {...(visual.attrs.unit ? { unit: visual.attrs.unit } : {})}
                        fontFamily={fontFamily}
                      />
                    ) : visual.type === 'chart' ? (
                      <ChartVisual
                        rows={visual.rows ?? []}
                        cues={segCues}
                        {...(visual.attrs.unit ? { unit: visual.attrs.unit } : {})}
                        fontFamily={fontFamily}
                      />
                    ) : visual.type === 'video' && videoMode(visual.attrs) !== 'blank' ? (
                      <VideoVisual
                        mode={videoMode(visual.attrs)}
                        {...(visual.attrs.src
                          ? { src: assetPaths[visual.attrs.src] ?? visual.attrs.src }
                          : {})}
                        start={Number(visual.attrs.start ?? 0)}
                        frames={Number(visual.attrs.clipFrames ?? 0)}
                        {...(visual.attrs.fit ? { fit: visual.attrs.fit } : {})}
                        {...(visual.attrs.clipFallback
                          ? {
                              fallback:
                                assetPaths[visual.attrs.clipFallback] ?? visual.attrs.clipFallback,
                            }
                          : {})}
                        span={Math.max(1, xf.extendTo - from)}
                        shown={Math.max(1, to - from)}
                        inset={g.mode === 'none' ? area.bottom : 0}
                      />
                    ) : visual.type === 'quote' ? (
                      <QuoteVisual
                        items={visual.items ?? []}
                        {...(visual.attrs.by ? { by: visual.attrs.by } : {})}
                        fontFamily={fontFamily}
                      />
                    ) : null}
                  </Handover>
                </MotionContext.Provider>
              </Sequence>
            ))}
            {g.mode === 'character' ? (
              <CharacterStage
                cast={cast}
                audio={scene.audio}
                reactions={scene.reactions}
                looks={scene.looks ?? []}
                motions={scene.motions ?? []}
                mouths={mouths}
                geometry={g}
                stage={stage}
                fps={fps}
                framing={scene.framing ?? {}}
                sceneId={scene.id}
                durationFrames={scene.durationFrames}
                idle={idle && !still}
                still={still}
                output={output}
              />
            ) : g.mode === 'avatar' ? (
              <CastStrip
                cast={cast}
                audio={scene.audio}
                geometry={g}
                portrait={narrowFrame}
                fontFamily={fontFamily}
              />
            ) : null}
            <Subtitles
              subtitles={scene.subtitles}
              lang={lang}
              fontFamily={fontFamily}
              mode={subtitleMode}
              metrics={m}
              portrait={narrowFrame}
              {...(speakers ? { speakers } : {})}
              {...(sideOf ? { sideOf, metricsFor } : {})}
            />
            {logo ? <Logo {...logo} /> : null}
            {transition === 'fade' ? <FadeEdges duration={scene.durationFrames} /> : null}
          </AbsoluteFill>
        </SubtitleLookContext.Provider>
      </AreaContext.Provider>
    </ThemeContext.Provider>
  );
};

const sceneMeta: CalculateMetadataFunction<SceneProps> = ({ props }) => ({
  durationInFrames: Math.max(1, props.scene.durationFrames),
  fps: props.fps,
  ...dims(props.aspect),
});

const placeholder: SceneProps = {
  scene: {
    id: 'empty',
    title: '',
    startFrame: 0,
    durationFrames: 1,
    visuals: [],
    audio: [],
    cues: [],
    subtitles: [],
    reactions: [],
    motions: [],
    looks: [],
    framing: {},
  },
  lang: 'ko',
  fps: 30,
  aspect: '16:9',
  subtitleMode: 'sentence',
  imageSizes: {},
  assetPaths: {},
  layout: 'presenter',
  cast: [],
  mouths: {},
  stage: { left: [], right: [] },
  idle: true,
  output: 'youtube',
  still: false,
  animation: 'full',
};

type ProbeProps = {
  lang: string;
  shape: DialogueShape;
  style?: { size?: number; position?: 'bottom' | 'middle' | 'top'; font?: string };
  items: ProbeItem[];
  results: ProbeResult[];
};

// Never rendered: `s2v check` reads the measured lines from the resolved props.
const probeMeta: CalculateMetadataFunction<ProbeProps> = async ({ props }) => ({
  props: {
    ...props,
    results: await measureSubtitles(props.items, props.lang, props.shape, props.style ?? {}),
  },
  durationInFrames: 1,
});

export const RemotionRoot: React.FC = () => (
  <>
    <Composition
      id="S2VScene"
      component={SceneComp}
      defaultProps={placeholder}
      calculateMetadata={sceneMeta}
      durationInFrames={1}
      fps={30}
      width={1920}
      height={1080}
    />
    <Composition
      id="S2VProbe"
      component={() => <AbsoluteFill />}
      defaultProps={
        {
          lang: 'ko',
          shape: { mode: 'none', left: 0, right: 0, portrait: false },
          items: [],
          results: [],
        } as ProbeProps
      }
      calculateMetadata={probeMeta}
      durationInFrames={1}
      fps={30}
      width={1920}
      height={1080}
    />
  </>
);
