export function mountMatlabResult() {
  const dataInput=document.getElementById('matlab-result-file');
  const plotInput=document.getElementById('matlab-plot-file');
  const output=document.getElementById('matlab-import-result');
  const image=document.getElementById('matlab-import-plot');
  const status=document.getElementById('matlab-import-status');
  let generation=0,plotUrl;

  dataInput.onchange=async()=>{
    output.hidden=true;
    const file=dataInput.files?.[0];
    const current=++generation;
    if(!file)return;
    try {
      if(file.size>200000)throw new Error('结果文件过大。');
      const data=JSON.parse(await file.text());
      if(data?.engine!=='matlab' || data.operation!=='polynomial' || !Array.isArray(data.coefficients)
          || data.coefficients.length<2 || data.coefficients.length>8 || !data.coefficients.every(Number.isFinite)
          || !Array.isArray(data.roots) || data.roots.length!==data.coefficients.length-1
          || !data.roots.every(value=>Number.isFinite(value?.real) && Number.isFinite(value?.imag))
          || !Array.isArray(data.points) || data.points.length<2 || data.points.length>501
          || !data.points.every(value=>Number.isFinite(value?.x) && Number.isFinite(value?.y)))
        throw new Error('请选择本机 MATLAB 工具生成的多项式结果 JSON。');
      if(current!==generation)return;
      output.textContent=JSON.stringify({coefficients:data.coefficients,roots:data.roots,points:data.points},null,2);
      output.hidden=false;
      status.textContent='已读取 '+ data.points.length +' 个结果点。';
    } catch(error) { if(current===generation)status.textContent=error.message; }
  };

  function clearPlot(){
    if(plotUrl)URL.revokeObjectURL(plotUrl);
    plotUrl=undefined;
    image.hidden=true;
    image.removeAttribute('src');
  }
  plotInput.onchange=()=>{
    clearPlot();
    const file=plotInput.files?.[0];
    if(!file)return;
    if(file.type!=='image/png' || file.size>5_000_000){status.textContent='请选择 5 MB 以内的 PNG 曲线文件。';return;}
    plotUrl=URL.createObjectURL(file);
    image.src=plotUrl;
    image.hidden=false;
  };
  image.onerror=()=>{clearPlot();status.textContent='无法预览此 PNG。';};
  addEventListener('pagehide',clearPlot,{once:true});
}
