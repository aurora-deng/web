import { declaredMediaType, uploadAttachment } from '../AttachmentUpload/AttachmentUpload.js?v=140e684974d82ee4';
export const dependencies={"resources":["$","state"],"commands":["api","formatBytes"],"types":[]};
/** AttachmentController: explicit use cases; shared state/other controllers arrive through context. */
export function createAttachmentController(context) {
  const {$,state,actions}=context;

  const api = (...args) => actions.api(...args);
  const formatBytes = (...args) => actions.formatBytes(...args);
  let previewUrl;
  const clearPreview=()=>{if(previewUrl) URL.revokeObjectURL(previewUrl);previewUrl=undefined;};
  addEventListener('pagehide',clearPreview,{once:true});
function uploadFile(file, onProgress) {
  return uploadAttachment(file, {
    request: api, csrf: state.csrf, chunkSize: state.capabilities?.uploads.chat.chunkBytes || 256 * 1024, onProgress,
  });
}

function showSelectedFile(file, progress = null) {
  const previous=state.selectedFile;
  state.selectedFile = file || null;
  const player=$('#selected-file-audio');
  if (player && previous!==state.selectedFile) {
    player.pause();
    clearPreview();
    player.hidden=true;
    player.removeAttribute('src');
    if (file && ['audio/webm','audio/ogg'].includes(declaredMediaType(file).split(';')[0])) {
      previewUrl=URL.createObjectURL(file);
      player.src=previewUrl;
      player.hidden=false;
    }
  }
  $('#selected-file').classList.toggle('hidden', !file);
  $('#selected-file-name').textContent = file ? `${file.name} · ${formatBytes(file.size)}` : '';
  $('#selected-file-progress').textContent = progress === null ? '' : `${Math.round(progress * 100)}%`;
}

  return {declaredMediaType,uploadFile,showSelectedFile};
}
