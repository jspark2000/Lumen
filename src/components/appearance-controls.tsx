"use client";
import { cn } from "@/lib/utils";
import {
  DEFAULT_PREFERENCES,
  FONT_GROUPS,
  type ReaderPreferences,
} from "@/lib/preferences";
import { Slider } from "./ui/slider";
import { Button } from "./ui/button";
const colors = [
  { name: "그레이", value: "#62666e", swatchClassName: "bg-[#62666e]" },
  { name: "블루", value: "#4775b4", swatchClassName: "bg-[#4775b4]" },
  { name: "그린", value: "#527c67", swatchClassName: "bg-[#527c67]" },
  { name: "라벤더", value: "#7a63bf", swatchClassName: "bg-[#7a63bf]" },
  { name: "샌드", value: "#927046", swatchClassName: "bg-[#927046]" },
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
      <section
        className={cn(
          "settings-section border-0 my-4 mx-0 pt-4 border-t-1 border-solid border-t-border",
          "[&_h3]:mt-0 [&_h3]:mr-0 [&_h3]:mb-[15px] [&_h3]:ml-0 [&_h3]:text-[13px] [&_h3]:font-[550]",
        )}
      >
        <h3>화면 테마</h3>
        <div className="theme-mode-controls flex gap-2 mb-3">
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
        <div
          className={cn(
            "theme-colors flex flex-wrap gap-2 items-center",
            "[&_>_button]:flex [&_>_button]:items-center [&_>_button]:gap-1.5 [&_>_button]:border [&_>_button]:border-solid [&_>_button]:border-border [&_>_button]:rounded-[7px] [&_>_button]:py-[7px]",
            "[&_>_button]:px-2 [&_>_button]:text-[11px]",
            "[&_>_button[aria-pressed='true']]:border-primary [&_>_button[aria-pressed='true']]:bg-accent",
            "[&_>_button_>_span]:h-3 [&_>_button_>_span]:w-3 [&_>_button_>_span]:rounded-full",
          )}
        >
          {colors.map((color) => (
            <button
              key={color.name}
              aria-label={`${color.name} 테마`}
              aria-pressed={preferences.accent === color.value}
              title={color.name}
              onClick={() => onChange({ ...preferences, accent: color.value })}
            >
              <span className={color.swatchClassName} />
              {color.name}
            </button>
          ))}
          <label
            className={cn(
              "custom-color flex gap-[7px] items-center text-[11px] text-subtle",
              "[&_input]:w-6 [&_input]:h-6 [&_input]:p-[1px] [&_input]:border [&_input]:border-solid [&_input]:border-border",
              "[&_input]:[background:none]",
              "[&_input]:rounded-[4px] [&_input]:cursor-pointer",
            )}
          >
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
      <section
        className={cn(
          "settings-section border-0 my-4 mx-0 pt-4 border-t-1 border-solid border-t-border",
          "[&_h3]:mt-0 [&_h3]:mr-0 [&_h3]:mb-[15px] [&_h3]:ml-0 [&_h3]:text-[13px] [&_h3]:font-[550]",
        )}
      >
        <div
          className={cn(
            "settings-section-heading flex justify-between items-center mb-4.5",
            "[&.settings-section-heading_h3]:m-0",
          )}
        >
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
        <div
          className={cn(
            "font-settings flex flex-col gap-3",
            "[&_>_div]:grid [&_>_div]:grid-cols-[105px_minmax(0,_1fr)_46px_15px] [&_>_div]:gap-3 [&_>_div]:items-center",
            "[&_label]:text-[12px] [&_label]:text-subtle",
            "[&_input]:p-[5px] [&_input]:w-11.5 [&_input]:border [&_input]:border-solid [&_input]:border-border [&_input]:rounded-[4px] [&_input]:bg-background [&_input]:text-[12px]",
            "[&_>_div_>_span]:text-[11px] [&_>_div_>_span]:text-muted-foreground",
            "mobile:[&_>_div]:grid-cols-[85px_minmax(0,_1fr)_42px_12px] mobile:[&_>_div]:gap-2",
          )}
        >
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
