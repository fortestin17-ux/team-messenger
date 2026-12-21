# Font stacks

## Full values

```
default  -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans KR","Malgun Gothic",sans-serif
rounded  "SF Pro Rounded",-apple-system,"Segoe UI Variable","Segoe UI","Noto Sans KR","Malgun Gothic",sans-serif
serif    "Noto Serif KR","Nanum Myeongjo",Georgia,"Times New Roman",serif
compact  "Malgun Gothic","Segoe UI",-apple-system,sans-serif
```

All four are **system** stacks: no web font, no network request, no FOUT, nothing to
self-host, and no licence to check. For an internal dashboard that is almost always the
right trade — a web font costs a render-blocking request on every cold load to change the
shape of letters nobody is reading for pleasure.

## Adding a stack

```js
createFontSetting({ stacks: { ...FONT_STACKS,
  mono: { label: 'Mono', stack: 'ui-monospace,SFMono-Regular,"Cascadia Mono","D2Coding",monospace' } } });
```

Checklist: a CJK face in the chain (`Noto Sans KR`, `Malgun Gothic`, `D2Coding`); a generic
family last; the label short enough for the picker; and `css()` re-emitted if you ship the
static stylesheet.

## The print exception

`export-pdf-print` sets its own family on `@media print`. A UI stack chosen for screen
legibility is not what a printed monthly report wants, and a customer picking `compact`
should not change what their client receives on paper. Keep the print stylesheet
independent of `--font-body`.

## Why one variable and not a class per component

The source had the stack written into `body` and into the chart text separately; they
drifted, and the charts kept the old face after the setting shipped. One variable, applied
at `:root`, with every component inheriting, is the only arrangement that cannot drift.
Components that must differ (code blocks, the Task ID column) declare their own family
explicitly and are listed in the stylesheet — a short, visible list.
