export default {
  slides: {
    outline: {
      menu: 'Paste an outline…', title: 'Slides from an outline', label: 'Outline',
      hint: 'One slide per heading (# or ##), or per line without indent in plain text. Indented or bulleted lines become the points. Looty picks a layout for each slide and fits the text size. Nothing leaves your device.',
      placeholder: '# Title of the talk\nA subtitle\n\n# Three goals\n- Learn\n- Build\n- Share\n\n# A quote\n> Imagination is more important than knowledge.\n\n— Einstein',
      create: 'Create the slides', cancel: 'Cancel',
    },
    suggest: {
      title: 'Suggestions', panel: 'Layout and alignment suggestions', show: 'Suggest', hide: 'Hide', enable: 'Offer layout and alignment suggestions',
      off: 'Suggestions are off for you. Turn them on to get layout and alignment ideas for a slide, on request.',
      none: 'Nothing to suggest for this slide.', apply: 'Apply', applied: 'Suggestion applied. You can undo it.',
      layout: 'Use the layout “{name}” for this slide.',
      fit: 'This text overflows its box. Shrink it from {from} to {size} to fit.',
      reset: { one: 'Put the moved text or image area back where the layout places it.', other: 'Put the moved text and image areas back where the layout places them.' },
      align: {
        left: { one: 'Align the left edges.', other: 'Align the left edges of {count} elements.' },
        right: { one: 'Align the right edges.', other: 'Align the right edges of {count} elements.' },
        top: { one: 'Align the top edges.', other: 'Align the top edges of {count} elements.' },
        bottom: { one: 'Align the bottom edges.', other: 'Align the bottom edges of {count} elements.' },
        middle: { one: 'Center it vertically.', other: 'Center {count} elements vertically on the same line.' },
      },
      distribute: {
        x: { one: 'Space them evenly.', other: 'Space {count} elements evenly across.' },
        y: { one: 'Space them evenly.', other: 'Space {count} elements evenly down.' },
      },
    },
  },
}
