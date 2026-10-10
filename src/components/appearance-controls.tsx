"use client";
import {
  DEFAULT_PREFERENCES,
  FONT_GROUPS,
  type ReaderPreferences,
} from "@/lib/preferences";
import { Slider } from "./ui/slider";
import { Button } from "./ui/button";
const colors = [
  { name: "그레이", value: "#62666e" },
  { name: "블루", value: "#4775b4" },
  { name: "그린", value: "#527c67" },
  { name: "라벤더", value: "#7a63bf" },
  { name: "샌드", value: "#927046" },
];
export default function AppearanceControls({
  preferences,
  onChange,
  dark,
  onTheme,
}: {
  preferences: ReaderPreferences;
  onChange: (preferences: ReaderPreferences) => void;
  dark: boolean;
  onTheme: (dark: boolean) => void;
}) {
  return (
    <>
      <section className="settings-section">
        <h3>화면 테마</h3>
        <div className="theme-mode-controls">
          <Button
            variant={!dark ? "default" : "outline"}
            size="sm"
            onClick={() => onTheme(false)}
            aria-pressed={!dark}
          >
            라이트
          </Button>
          <Button
            variant={dark ? "default" : "outline"}
            size="sm"
            onClick={() => onTheme(true)}
            aria-pressed={dark}
          >
            다크
          </Button>
        </div>
        <div className="theme-colors">
          {colors.map((color) => (
            <button
              key={color.name}
              aria-label={`${color.name} 테마`}
              aria-pressed={preferences.accent === color.value}
              title={color.name}
              onClick={() => onChange({ ...preferences, accent: color.value })}
            >
              <span style={{ background: color.value }} />
              {color.name}
            </button>
          ))}
          <label className="custom-color">
            직접 선택
            <input
              type="color"
              aria-label="테마 색상 직접 선택"
              value={preferences.accent}
              onChange={(event) =>
                onChange({ ...preferences, accent: event.target.value })
              }
            />
          </label>
        </div>
      </section>
      <section className="settings-section">
        <div className="settings-section-heading">
          <h3>항목별 글자 크기</h3>
          <Button
            variant="ghost"
            size="xs"
            onClick={() =>
              onChange({
                ...preferences,
                fonts: { ...DEFAULT_PREFERENCES.fonts },
              })
            }
          >
            기본 크기로
          </Button>
        </div>
        <div className="font-settings">
          {FONT_GROUPS.map((group) => (
            <div key={group.id}>
              <label htmlFor={`font-${group.id}`}>{group.label}</label>
              <Slider
                aria-label={`${group.label} 글자 크기`}
                min={group.min}
                max={group.max}
                step={1}
                value={[preferences.fonts[group.id]]}
                onValueChange={([size]) =>
                  onChange({
                    ...preferences,
                    fonts: { ...preferences.fonts, [group.id]: size },
                  })
                }
              />
              <input
                id={`font-${group.id}`}
                type="number"
                min={group.min}
                max={group.max}
                aria-label={`${group.label} 글자 크기 입력`}
                key={preferences.fonts[group.id]}
                defaultValue={preferences.fonts[group.id]}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
                onBlur={(event) => {
                  const value = Number(event.target.value);
                  if (Number.isFinite(value))
                    onChange({
                      ...preferences,
                      fonts: {
                        ...preferences.fonts,
                        [group.id]: Math.min(
                          group.max,
                          Math.max(group.min, value),
                        ),
                      },
                    });
                }}
              />
              <span>px</span>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
