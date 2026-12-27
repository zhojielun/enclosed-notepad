import { getPublicSettings } from '../settings/public-settings';

export { getEditorStyle };

function getEditorStyle() {
  const { editorMargin, editorMaxWidth, editorFontSize, editorLineHeight } = getPublicSettings();
  // A large margin shrinks on small screens, to leave at least 320px to the text
  const margin = `min(${editorMargin}px, max(20px, 50% - 160px))`;

  return {
    'padding-inline': editorMaxWidth === null ? margin : `max(${margin}, 50% - ${editorMaxWidth / 2}px)`,
    'font-size': `${editorFontSize}px`,
    'line-height': editorLineHeight,
  };
}
