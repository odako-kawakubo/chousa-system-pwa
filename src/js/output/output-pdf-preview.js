/**
 * 実PDFをPDF.jsで1ページずつ描画するレビュー専用モジュール。
 * 100%を「現在の表示領域へA4全体が収まる倍率」とし、そこを基準に拡大縮小する。
 */
const PDFJS_URL='https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
const PDFJS_WORKER_URL='https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';

let pdfJsPromise=null;

async function loadPdfJs(){
  if(!pdfJsPromise){
    pdfJsPromise=import(PDFJS_URL).then((pdfjsLib)=>{
      pdfjsLib.GlobalWorkerOptions.workerSrc=PDFJS_WORKER_URL;
      return pdfjsLib;
    });
  }
  return pdfJsPromise;
}

export class OutputPdfPreview{
  constructor(host){
    this.host=host;
    this.pdf=null;
    this.page=1;
    this.zoom=100;
    this.renderToken=0;
    this.renderTask=null;
    this.loadingTask=null;
    this.destroyed=false;
  }

  async load(blob,{page=1,zoom=100}={}){
    if(this.destroyed)return null;
    const pdfjsLib=await loadPdfJs();
    if(this.destroyed)return null;
    const data=await blob.arrayBuffer();
    if(this.destroyed)return null;
    const task=pdfjsLib.getDocument({data});
    this.loadingTask=task;
    const pdf=await task.promise;
    this.loadingTask=null;
    if(this.destroyed){
      void pdf.destroy();
      return null;
    }
    this.pdf=pdf;
    this.page=Math.max(1,Math.min(Number(page)||1,this.pageCount));
    this.zoom=Math.max(50,Math.min(200,Number(zoom)||100));
    await this.render();
    return this.destroyed?null:{pageCount:this.pageCount,page:this.page,zoom:this.zoom};
  }

  get pageCount(){return this.pdf?.numPages||1;}

  async setPage(page){
    this.page=Math.max(1,Math.min(Number(page)||1,this.pageCount));
    await this.render();
    return this.page;
  }

  async setZoom(zoom){
    this.zoom=Math.max(50,Math.min(200,Number(zoom)||100));
    await this.render();
    return this.zoom;
  }

  async render(){
    if(this.destroyed||!this.host||!this.pdf)return;
    const token=++this.renderToken;
    if(this.renderTask){
      try{this.renderTask.cancel();}catch{/* no-op */}
      this.renderTask=null;
    }

    const page=await this.pdf.getPage(this.page);
    if(this.destroyed||token!==this.renderToken)return;

    const baseViewport=page.getViewport({scale:1});
    const availableWidth=Math.max(120,this.host.clientWidth-24);
    const availableHeight=Math.max(200,this.host.clientHeight-24);
    const fitScale=Math.min(availableWidth/baseViewport.width,availableHeight/baseViewport.height);
    const cssScale=fitScale*(this.zoom/100);
    const dpr=Math.min(2,Math.max(1,window.devicePixelRatio||1));
    const viewport=page.getViewport({scale:cssScale*dpr});

    let canvas=this.host.querySelector('canvas.output-pdf-canvas');
    if(!canvas){
      this.host.innerHTML='<div class="output-pdf-canvas-wrap"><canvas class="output-pdf-canvas" aria-label="実PDFレビュー"></canvas></div>';
      canvas=this.host.querySelector('canvas.output-pdf-canvas');
    }
    const wrap=canvas.closest('.output-pdf-canvas-wrap');
    canvas.width=Math.ceil(viewport.width);
    canvas.height=Math.ceil(viewport.height);
    canvas.style.width=`${Math.ceil(viewport.width/dpr)}px`;
    canvas.style.height=`${Math.ceil(viewport.height/dpr)}px`;
    if(wrap){
      wrap.style.width=canvas.style.width;
      wrap.style.height=canvas.style.height;
    }

    const context=canvas.getContext('2d',{alpha:false});
    this.renderTask=page.render({canvasContext:context,viewport});
    try{
      await this.renderTask.promise;
    }catch(error){
      if(error?.name!=='RenderingCancelledException')throw error;
    }finally{
      if(token===this.renderToken)this.renderTask=null;
    }
  }

  destroy(){
    // 旧loadの完了後に再度destroyされても新rendererのhostを消さない。
    if(this.destroyed)return;
    this.destroyed=true;
    this.renderToken+=1;
    if(this.loadingTask){
      try{void this.loadingTask.destroy();}catch{/* no-op */}
      this.loadingTask=null;
    }
    if(this.renderTask){
      try{this.renderTask.cancel();}catch{/* no-op */}
      this.renderTask=null;
    }
    this.pdf?.destroy?.();
    this.pdf=null;
    if(this.host)this.host.innerHTML='';
  }
}
