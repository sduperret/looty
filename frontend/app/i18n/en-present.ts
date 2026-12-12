export default {
  present: {
    start: 'Present', startFrom: 'Present from this slide', presenterView: 'Presenter view', presenterWindow: 'Open the presenter view in a new window', oneScreen: 'Only one screen detected: the show stays in this window and the presenter view opens separately.', secondScreen: 'Presentation opened on the second screen; presenter view stays on this one.', exit: 'Exit presentation',
    slideOf: 'Slide {n} of {total}', announce: 'Slide {n} of {total}. {text}', noText: 'No text on this slide.', controls: 'Presentation controls', stage: 'Presentation',
    prev: 'Previous', next: 'Next', first: 'First slide', last: 'Last slide', grid: 'All slides', gridHint: 'Choose a slide', closeGrid: 'Close the overview', jump: 'Go to slide', jumpPlaceholder: 'Slide number',
    black: 'Black screen', white: 'White screen', laser: 'Laser pointer', zoomIn: 'Zoom in', zoomOut: 'Zoom out', zoomReset: 'Reset zoom', fullscreen: 'Full screen',
    keys: 'Keys', keysHelp: 'Arrows, space, Page up and Page down to move. Home, End, a number then Enter to jump. B or W for a black or white screen, G for the overview, L for the laser pointer, + and - to zoom, F for full screen, Esc to leave.',
    share: 'Let others follow me', sharing: 'Others can follow you', notSharing: 'Nobody can follow you',
    presenting: '{name} is presenting', follow: 'Follow', following: 'Following {name}', detached: 'You are browsing on your own', backToPresenter: 'Back to presenter', leave: 'Stop following', presenterEnded: 'The presenter stopped sharing',
    reducedMotion: 'Animations reduced',
    // Presenter view
    notes: 'Speaker notes', notesPlaceholder: 'Notes only you see while presenting', noNotes: 'No notes for this slide.', current: 'Current slide', upNext: 'Next', endOfShow: 'End of the presentation',
    elapsed: 'Elapsed', clock: 'Time', timerStart: 'Start the timer', timerPause: 'Pause the timer', timerResume: 'Resume the timer', timerReset: 'Reset the timer', progress: 'Progress', step: 'Step {n} of {total}',
    notesBigger: 'Larger notes', notesSmaller: 'Smaller notes', waiting: 'Loading the presentation…', openShow: 'Open the slide show', syncHint: 'This window follows the slide show opened in another window of this browser.',
    // Editor
    panel: 'Presentation', transition: 'Transition', transitionDefault: 'Same as the presentation', transitionDeck: 'Default transition', transitions: { none: 'None', fade: 'Fade', slide: 'Slide', zoom: 'Zoom' },
    animations: 'Animations', animationsHint: 'Select an element, then add an animation. Animations play in the order below.', addAnimation: 'Add an animation to the selection',
    kinds: { appear: 'Appear', fade: 'Fade in', move: 'Move in' }, triggers: { click: 'On click', after: 'After previous' }, animKind: 'Effect', animTrigger: 'Start', animRemove: 'Remove the animation', animUp: 'Play earlier', animDown: 'Play later',
    animElement: 'Animation {n}: {name}', speakerNotes: 'Speaker notes', speakerNotesHint: 'Shown in the presenter view, never on the slide.',
    // Public and kiosk
    publicTitle: 'Shared presentation', kiosk: 'Loop', kioskOn: 'Loop automatically', kioskEvery: 'Seconds per slide', startShow: 'Start the slide show', empty: 'This presentation is empty.', embed: 'Presentation', print: 'Print', printSlideOf: 'Slide {n} of {total}', printPart: 'notes, part {n} of {total}', printNoNotes: 'No notes for this slide.',
    export: {
      menu: 'Export and import', png: 'This slide as PNG', pngAll: 'All slides as PNG (zip)', svg: 'This slide as SVG', svgAll: 'All slides as SVG (zip)', markdown: 'Markdown (.md)', html: 'Standalone HTML page', importOutline: 'Import an outline…', print: 'Print or save as PDF', printNotes: 'Print or save as PDF, with speaker notes',
      working: 'Exporting…', progress: 'Exporting slide {done} of {total}…', done: 'Exported {name}', failed: 'The export failed. Try again.',
      pptx: 'PowerPoint (.pptx)', importPptx: 'Import a PowerPoint or OpenDocument file (.pptx, .odp)…',
      imagesMissing: { one: '1 image could not be embedded and is missing from the export.', other: '{count} images could not be embedded and are missing from the export.' },
      importDone: { one: '1 slide imported.', other: '{count} slides imported.' }, importEmpty: 'No slide found. Start each slide with a # or ## heading.', importFailed: 'This file could not be read.', importTooBig: 'This file is too large (1 MB at most).', importLimits: 'Some content was left out to respect the limits of a presentation: {details}.',
      limitSlides: { one: '1 slide beyond the limit of {max}', other: '{count} slides beyond the limit of {max}' }, limitTexts: { one: '1 text cut to its maximum length', other: '{count} texts cut to their maximum length' },
      limitTables: { one: '1 table cut to its maximum size', other: '{count} tables cut to their maximum size' }, limitElements: { one: '1 element beyond the limit per slide', other: '{count} elements beyond the limit per slide' },
    },
    // PowerPoint and OpenDocument conversion report (issues #498, #499 and #535)
    convert: {
      importing: 'Importing…',
      title: 'Conversion report', close: 'Close',
      exportIntro: { one: 'Exported 1 slide. Some content has no exact PowerPoint equivalent.', other: 'Exported {count} slides. Some content has no exact PowerPoint equivalent.' },
      importIntro: { one: 'Imported 1 slide. Some content could not be converted exactly.', other: 'Imported {count} slides. Some content could not be converted exactly.' },
      importDone: { one: 'Imported 1 slide from the file.', other: 'Imported {count} slides from the file.' },
      seeReport: 'See the report', slide: 'Slide {n}', deck: 'Whole presentation',
      kinds: { unsupported: 'Left out', approximated: 'Converted approximately', skipped: 'Skipped because of limits', truncated: 'Cut to the limits', info: 'Good to know' },
      errors: {
        tooBig: 'This file is too large (50 MB at most).', notZip: 'This file is not a presentation (.pptx or .odp).',
        zipBomb: 'This file would expand to far more data than Looty accepts, so it was refused.', invalid: 'This presentation could not be read. Save it again as .pptx and retry.', empty: 'This file has no slide.',
      },
      what: {
        icon: 'Icon (no PowerPoint equivalent)', group: 'Group', unknown: 'Element of a newer version', shape: 'Shape', image: 'Image without source', table: 'Table', chart: 'Chart', embed: 'Embed, written as a link',
        math: 'Formula, written as LaTeX text', imageFilters: 'Image filters', imageMask: 'Rounded image mask', imageMissing: 'Image that could not be read', imageCrop: 'Image crop, not applied', imageFormat: 'Image in an unsupported format', imageLinked: 'Image linked from outside the file',
        imageTooBig: 'Image larger than 10 MB', imageUpload: 'Image that could not be uploaded', backgroundImage: 'Picture background', gradient: 'Gradient, reduced to one colour', pictureFill: 'Picture fill',
        rotatedGroup: 'Rotated group', connectorRoute: 'Curved or elbow connector, drawn straight', polyline: 'Broken line, drawn as segments', textColors: 'Several text colours, reduced to one per text box',
        mergedCells: 'Merged table cells', smartArt: 'SmartArt diagram', object: 'Embedded object', media: 'Video or audio', animations: 'Animations and transitions', slideSize: 'Slide size, fitted to 16:9',
        fonts: 'Fonts replaced by the theme font', masterContent: 'Decoration from the slide master (logos, banners)', slides: 'Slides beyond the limit', elements: 'Elements beyond the limit per slide', text: 'Text cut to the maximum length', notes: 'Notes cut to the maximum length',
      },
    },
  },
}
