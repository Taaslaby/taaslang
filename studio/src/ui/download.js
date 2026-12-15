// Both the text export and project export download data produced locally.
export function download(text, filename, type) {
  const blob = text instanceof Blob ? text : new Blob([text], { type: type + ';charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
