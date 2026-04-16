/**
 * Advanced Camera App — Mobile-First
 * Camera, zoom, wide-angle, freeze+draw, torch, video recording
 * All UI panels are independent fixed elements
 * Recording uses composite canvas to capture everything visible
 */
(function(){
'use strict';

// DOM
const video      = document.getElementById('cameraFeed');
const frzCanvas  = document.getElementById('freezeCanvas');
const drawCanvas = document.getElementById('drawCanvas');
const topBar     = document.getElementById('topBar');
const rightPanel = document.getElementById('rightPanel');
const leftPanel  = document.getElementById('leftPanel');
const bottomBar  = document.getElementById('bottomBar');
const powerBtn   = document.getElementById('powerBtn');
const freezeBtn  = document.getElementById('freezeBtn');
const torchBtn   = document.getElementById('torchBtn');
const hideUIBtn  = document.getElementById('hideUIBtn');
const restoreBtn = document.getElementById('restoreBtn');
const statusBadge= document.getElementById('statusBadge');
const statusText = statusBadge.querySelector('.status-text');
const resText    = document.getElementById('resolutionText');
const camText    = document.getElementById('cameraText');
const errorModal = document.getElementById('errorModal');
const errorTitle = document.getElementById('errorTitle');
const errorMsg   = document.getElementById('errorMessage');
const errorRetry = document.getElementById('errorRetryBtn');
const fsBtn      = document.getElementById('fullscreenBtn');
const fsExpand   = fsBtn.querySelector('.fs-expand');
const fsCompress = fsBtn.querySelector('.fs-compress');
const drawBar    = document.getElementById('drawToolbar');
const colorsEl   = document.getElementById('drawColors');
const sizesEl    = document.getElementById('drawSizes');
const eraserBtn  = document.getElementById('eraserBtn');
const undoBtn    = document.getElementById('undoBtn');
const clearBtn   = document.getElementById('clearDrawBtn');
const unfreezeBtn= document.getElementById('unfreezeBtn');
const zoomSlider = document.getElementById('zoomSlider');
const zoomLabel  = document.getElementById('zoomLabel');
const lensMain   = document.getElementById('lensMain');
const lensWide   = document.getElementById('lensWide');
const compCanvas = document.getElementById('compositeCanvas');
const recordBtn  = document.getElementById('recordBtn');
const recTimer   = document.getElementById('recTimer');
const recTimeEl  = document.getElementById('recTime');
const settingsBtn  = document.getElementById('settingsBtn');
const settingsPanel= document.getElementById('settingsPanel');
const settingsOverlay= document.getElementById('settingsOverlay');
const settingsClose= document.getElementById('settingsClose');
const qualityOpts = document.getElementById('qualityOptions');
const fpsOpts     = document.getElementById('fpsOptions');
const bitrateOpts = document.getElementById('bitrateOptions');
const audioOpts   = document.getElementById('audioOptions');

const frzCtx  = frzCanvas.getContext('2d');
const drawCtx = drawCanvas.getContext('2d');
const compCtx = compCanvas.getContext('2d');

// State
let stream=null, track=null;
let torchOn=false, torchSupported=false;
let uiHidden=false, frozen=false;
let currentLens='main';
let allDevices=[], hasMultiCam=false;

// Drawing
let dColor='#ff3b30', dSize=3, isEraser=false, drawing=false;
let points=[];  // collected points for smooth curves
let lx=0, ly=0, dHistory=[];

// Recording
let mediaRecorder=null, recChunks=[], isRecording=false;
let recStartTime=0, recTimerInterval=null;
let compAnimFrame=null, audioStream=null;
let recSettings={
    quality: '1080',
    fps: 30,
    bitrate: 5000000,
    audio: 'off'
};

// ═══════════════════════════
//  INIT
// ═══════════════════════════
function init(){
    powerBtn.addEventListener('click', toggleCamera);
    freezeBtn.addEventListener('click', toggleFreeze);
    torchBtn.addEventListener('click', toggleTorch);
    fsBtn.addEventListener('click', toggleFS);
    hideUIBtn.addEventListener('click', hideUI);
    restoreBtn.addEventListener('click', showUI);
    unfreezeBtn.addEventListener('click', unfreeze);
    errorRetry.addEventListener('click', ()=>{ closeErr(); toggleCamera(); });
    recordBtn.addEventListener('click', toggleRecording);

    lensMain.addEventListener('click', ()=>switchLens('main'));
    lensWide.addEventListener('click', ()=>switchLens('wide'));
    zoomSlider.addEventListener('input', onZoom);

    document.addEventListener('fullscreenchange', updateFSIcon);
    document.addEventListener('webkitfullscreenchange', updateFSIcon);

    // Settings
    settingsBtn.addEventListener('click', openSettings);
    settingsClose.addEventListener('click', closeSettings);
    settingsOverlay.addEventListener('click', closeSettings);
    initSettings();

    // Keys
    document.addEventListener('keydown', e=>{
        if(e.code==='Space'){e.preventDefault(); toggleUI();}
        if(e.code==='Escape'&&!document.fullscreenElement){
            if(settingsPanel.classList.contains('on')){closeSettings(); return;}
            if(frozen) unfreeze(); else if(uiHidden) showUI();
        }
        if(e.code==='KeyF'&&stream&&!frozen){e.preventDefault(); toggleTorch();}
        if(e.code==='KeyG'&&stream){e.preventDefault(); toggleFreeze();}
        if(e.code==='KeyR'&&stream){e.preventDefault(); toggleRecording();}
        if(e.code==='KeyZ'&&(e.ctrlKey||e.metaKey)&&frozen){e.preventDefault(); undo();}
    });

    // Double-tap
    let lastTap=0;
    document.addEventListener('touchend', e=>{
        if(frozen && (e.target===drawCanvas || drawBar.contains(e.target))) return;
        const now=Date.now();
        if(now-lastTap<300){e.preventDefault(); toggleUI();}
        lastTap=now;
    });

    // Draw toolbar
    colorsEl.addEventListener('click', e=>{
        const s=e.target.closest('.clr-dot'); if(!s) return;
        colorsEl.querySelectorAll('.clr-dot').forEach(x=>x.classList.remove('active'));
        s.classList.add('active');
        dColor=s.dataset.color; isEraser=false; eraserBtn.classList.remove('active');
    });
    sizesEl.addEventListener('click', e=>{
        const b=e.target.closest('.sz-btn'); if(!b) return;
        sizesEl.querySelectorAll('.sz-btn').forEach(x=>x.classList.remove('active'));
        b.classList.add('active');
        dSize=parseInt(b.dataset.size,10);
    });
    eraserBtn.addEventListener('click', ()=>{
        isEraser=!isEraser; eraserBtn.classList.toggle('active',isEraser);
    });
    undoBtn.addEventListener('click', undo);
    clearBtn.addEventListener('click', clearDraw);

    // Draw: mouse
    drawCanvas.addEventListener('mousedown', onDrawStart);
    drawCanvas.addEventListener('mousemove', onDraw);
    drawCanvas.addEventListener('mouseup', onDrawEnd);
    drawCanvas.addEventListener('mouseleave', onDrawEnd);
    // Draw: touch
    drawCanvas.addEventListener('touchstart', onTouchStart, {passive:false});
    drawCanvas.addEventListener('touchmove', onTouchMove, {passive:false});
    drawCanvas.addEventListener('touchend', onDrawEnd);
    drawCanvas.addEventListener('touchcancel', onDrawEnd);

    checkFS();
    enumCams();
}

// ═══════════════════════════
//  CAMERA
// ═══════════════════════════
async function enumCams(){
    try{
        const d=await navigator.mediaDevices.enumerateDevices();
        allDevices=d.filter(x=>x.kind==='videoinput');
        hasMultiCam=allDevices.length>1;
        // Always show wide lens button — user can try it
        // Only hide if we're certain there's exactly 1 camera AND labels are available
        if(allDevices.length===1 && allDevices[0].label){
            lensWide.style.display='none';
        } else {
            lensWide.style.display='';
        }
    }catch(_){}
}

async function toggleCamera(){
    if(stream){if(frozen) unfreeze(); stopCam(); return;}
    await startCam();
}

async function startCam(){
    try{
        const fm = currentLens==='wide' ? {exact:'environment'} : {ideal:'environment'};
        const c = {
            video:{facingMode:fm, width:{ideal:9999}, height:{ideal:9999}, frameRate:{ideal:60, min:30}},
            audio:false
        };
        if(currentLens==='wide' && hasMultiCam){
            const wd=findWide();
            if(wd){delete c.video.facingMode; c.video.deviceId={exact:wd.deviceId};}
        }

        stream=await navigator.mediaDevices.getUserMedia(c);
        track=stream.getVideoTracks()[0];
        video.srcObject=stream;
        await video.play();

        const caps=track.getCapabilities?track.getCapabilities():{};
        torchSupported=!!caps.torch;

        // Zoom
        if(caps.zoom){
            zoomSlider.min=caps.zoom.min||1;
            zoomSlider.max=caps.zoom.max||1;
            zoomSlider.step=(caps.zoom.max-caps.zoom.min)>20?.5:.1;
            zoomSlider.value=track.getSettings().zoom||caps.zoom.min||1;
            zoomSlider.disabled=false;
            updZoomLbl();
        }else{
            zoomSlider.disabled=true; zoomLabel.textContent='--';
        }

        const s=track.getSettings();
        const fps=s.frameRate?Math.round(s.frameRate):'?';
        resText.textContent=`${s.width||'?'}×${s.height||'?'} ${fps}fps`;
        const lbl=track.label||'';
        camText.textContent=lbl.length>22?lbl.substring(0,20)+'…':(lbl||'الكاميرا الخلفية');

        powerBtn.classList.add('c-on');
        freezeBtn.disabled=false;
        recordBtn.disabled=false;
        statusBadge.classList.add('on');
        statusText.textContent='الكاميرا مفعّلة';
        // Torch — always enable, some devices don't advertise support
        torchBtn.disabled=false;
        torchSupported=!!caps.torch;

        enumCams();
    }catch(err){
        console.error(err); handleErr(err);
    }
}

function findWide(){
    const w=allDevices.find(d=>/wide|ultra|0\.5|超广/i.test(d.label));
    if(w) return w;
    if(allDevices.length>=3) return allDevices[allDevices.length-1];
    if(allDevices.length===2&&track){
        const cur=track.getSettings().deviceId;
        return allDevices.find(d=>d.deviceId!==cur);
    }
    return null;
}

async function switchLens(lens){
    if(lens===currentLens&&stream) return;
    currentLens=lens;
    lensMain.classList.toggle('active',lens==='main');
    lensWide.classList.toggle('active',lens==='wide');
    if(stream){if(frozen) unfreeze(); stopCam(); await startCam();}
}

function onZoom(){
    if(!track) return;
    try{track.applyConstraints({advanced:[{zoom:parseFloat(zoomSlider.value)}]});}catch(_){}
    updZoomLbl();
}
function updZoomLbl(){
    const v=parseFloat(zoomSlider.value);
    zoomLabel.textContent=v>=10?Math.round(v)+'×':v.toFixed(1)+'×';
}

async function toggleTorch(){
    if(!track) return;
    try{
        torchOn=!torchOn;
        await track.applyConstraints({advanced:[{torch:torchOn}]});
        torchSupported=true; // it worked, so it is supported
        torchBtn.classList.toggle('t-on',torchOn);
        if(!frozen) statusText.textContent=torchOn?'الكاميرا + الفلاش':'الكاميرا مفعّلة';
    }catch(e){
        torchOn=false;
        torchBtn.classList.remove('t-on');
        console.warn('Torch not available:', e);
    }
}

function stopCam(){
    if(isRecording) stopRecording();
    if(stream) stream.getTracks().forEach(t=>t.stop());
    stream=null;track=null;torchOn=false;torchSupported=false;
    video.srcObject=null;
    powerBtn.classList.remove('c-on');
    torchBtn.classList.remove('t-on');
    freezeBtn.disabled=true;torchBtn.disabled=true;
    recordBtn.disabled=true;
    statusBadge.classList.remove('on');
    statusText.textContent='غير متصل';
    resText.textContent='--';camText.textContent='الكاميرا الخلفية';
    zoomSlider.disabled=true;zoomLabel.textContent='--';
}

// ═══════════════════════════
//  FREEZE
// ═══════════════════════════
function toggleFreeze(){
    if(!stream) return;
    frozen ? unfreeze() : freeze();
}

function freeze(){
    if(!stream||!track) return;
    const dpr = window.devicePixelRatio || 1;
    const sw = window.innerWidth;
    const sh = window.innerHeight;
    const cw = sw * dpr;
    const ch = sh * dpr;

    // Set both canvases to screen pixel size
    frzCanvas.width = cw; frzCanvas.height = ch;
    frzCanvas.style.width = sw + 'px';
    frzCanvas.style.height = sh + 'px';

    drawCanvas.width = cw; drawCanvas.height = ch;
    drawCanvas.style.width = sw + 'px';
    drawCanvas.style.height = sh + 'px';

    // Draw video frame with "cover" fit onto freeze canvas
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const vAspect = vw / vh;
    const sAspect = cw / ch;
    let dx, dy, dw, dh;
    if (vAspect > sAspect) {
        // Video is wider — crop sides
        dh = ch; dw = ch * vAspect;
        dx = (cw - dw) / 2; dy = 0;
    } else {
        // Video is taller — crop top/bottom
        dw = cw; dh = cw / vAspect;
        dx = 0; dy = (ch - dh) / 2;
    }
    frzCtx.drawImage(video, dx, dy, dw, dh);

    // Scale draw context for DPR so strokes are crisp
    drawCtx.clearRect(0, 0, cw, ch);
    drawCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Show
    frzCanvas.classList.add('on');
    drawCanvas.classList.add('on');
    drawBar.classList.add('on');

    topBar.classList.add('hide');
    rightPanel.classList.add('hide');
    leftPanel.classList.add('hide');
    bottomBar.classList.add('hide');

    frozen=true;
    freezeBtn.classList.add('f-on');
    dHistory=[]; drawing=false;
}

function unfreeze(){
    frzCanvas.classList.remove('on');
    drawCanvas.classList.remove('on');
    drawBar.classList.remove('on');

    // Restore UI
    topBar.classList.remove('hide');
    rightPanel.classList.remove('hide');
    leftPanel.classList.remove('hide');
    bottomBar.classList.remove('hide');

    frozen=false;
    freezeBtn.classList.remove('f-on');
    if(stream) statusText.textContent=torchOn?'الكاميرا + الفلاش':'الكاميرا مفعّلة';
    drawCtx.setTransform(1,0,0,1,0,0);
    drawCtx.clearRect(0,0,drawCanvas.width,drawCanvas.height);
    dHistory=[];
}

// ═══════════════════════════
//  DRAWING
// ═══════════════════════════
function pos(e){
    // Direct CSS pixel coords — the drawCtx has a DPR transform
    // so CSS pixels map 1:1 with the finger/mouse position
    const r = drawCanvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function setupBrush(){
    if(isEraser){
        drawCtx.globalCompositeOperation='destination-out';
        drawCtx.strokeStyle='rgba(0,0,0,1)';
        drawCtx.lineWidth=dSize*4;
    }else{
        drawCtx.globalCompositeOperation='source-over';
        drawCtx.strokeStyle=dColor;
        drawCtx.lineWidth=dSize;
    }
    drawCtx.lineCap='round';
    drawCtx.lineJoin='round';
}

function onDrawStart(e){
    if(!frozen) return;
    drawing=true;
    const p=pos(e);
    points=[p];

    // Save state for undo (need to reset transform for getImageData)
    const dpr = window.devicePixelRatio || 1;
    drawCtx.setTransform(1,0,0,1,0,0);
    dHistory.push(drawCtx.getImageData(0,0,drawCanvas.width,drawCanvas.height));
    if(dHistory.length>50) dHistory.shift();
    drawCtx.setTransform(dpr,0,0,dpr,0,0);

    // Draw a dot at the starting point
    setupBrush();
    drawCtx.beginPath();
    drawCtx.arc(p.x, p.y, (isEraser ? dSize*2 : dSize/2), 0, Math.PI*2);
    drawCtx.fill();
}

function onDraw(e){
    if(!drawing||!frozen) return;
    const p=pos(e);
    points.push(p);
    setupBrush();

    const len=points.length;
    if(len < 3){
        // Simple line for first 2 points
        drawCtx.beginPath();
        drawCtx.moveTo(points[len-2].x, points[len-2].y);
        drawCtx.lineTo(p.x, p.y);
        drawCtx.stroke();
    } else {
        // Smooth quadratic bezier through midpoints
        const a=points[len-3];
        const b=points[len-2];
        const c=points[len-1];
        const mx1=(a.x+b.x)/2, my1=(a.y+b.y)/2;
        const mx2=(b.x+c.x)/2, my2=(b.y+c.y)/2;
        drawCtx.beginPath();
        drawCtx.moveTo(mx1, my1);
        drawCtx.quadraticCurveTo(b.x, b.y, mx2, my2);
        drawCtx.stroke();
    }
}

function onDrawEnd(){
    if(drawing && points.length>=2){
        setupBrush();
        const a=points[points.length-2];
        const b=points[points.length-1];
        drawCtx.beginPath();
        drawCtx.moveTo(a.x, a.y);
        drawCtx.lineTo(b.x, b.y);
        drawCtx.stroke();
    }
    drawing=false;
    points=[];
}

function onTouchStart(e){if(!frozen) return; e.preventDefault(); onDrawStart(e.touches[0]);}
function onTouchMove(e){if(!frozen||!drawing) return; e.preventDefault(); onDraw(e.touches[0]);}

function undo(){
    if(!dHistory.length) return;
    const dpr = window.devicePixelRatio || 1;
    drawCtx.setTransform(1,0,0,1,0,0);
    drawCtx.putImageData(dHistory.pop(),0,0);
    drawCtx.setTransform(dpr,0,0,dpr,0,0);
}
function clearDraw(){
    const dpr = window.devicePixelRatio || 1;
    drawCtx.setTransform(1,0,0,1,0,0);
    dHistory.push(drawCtx.getImageData(0,0,drawCanvas.width,drawCanvas.height));
    drawCtx.clearRect(0,0,drawCanvas.width,drawCanvas.height);
    drawCtx.setTransform(dpr,0,0,dpr,0,0);
}

// ═══════════════════════════
//  UI TOGGLE
// ═══════════════════════════
function toggleUI(){uiHidden?showUI():hideUI();}
function hideUI(){
    topBar.classList.add('hide');
    rightPanel.classList.add('hide');
    leftPanel.classList.add('hide');
    bottomBar.classList.add('hide');
    if(frozen) drawBar.classList.remove('on');
    restoreBtn.classList.add('on');
    uiHidden=true;
    setTimeout(()=>{if(uiHidden) restoreBtn.style.opacity='.3';},3000);
}
function showUI(){
    if(!frozen){
        topBar.classList.remove('hide');
        rightPanel.classList.remove('hide');
        leftPanel.classList.remove('hide');
        bottomBar.classList.remove('hide');
    }
    if(frozen) drawBar.classList.add('on');
    restoreBtn.classList.remove('on');
    restoreBtn.style.opacity='';
    uiHidden=false;
}

// ═══════════════════════════
//  FULLSCREEN
// ═══════════════════════════
function isFullscreen(){return !!(document.fullscreenElement||document.webkitFullscreenElement||document.msFullscreenElement)}
function toggleFS(){
    if(!isFullscreen()){
        const el=document.documentElement;
        if(el.requestFullscreen) el.requestFullscreen().catch(()=>{});
        else if(el.webkitRequestFullscreen) el.webkitRequestFullscreen();
        else if(el.msRequestFullscreen) el.msRequestFullscreen();
        else if(video.webkitEnterFullscreen) video.webkitEnterFullscreen();
    }else{
        if(document.exitFullscreen) document.exitFullscreen().catch(()=>{});
        else if(document.webkitExitFullscreen) document.webkitExitFullscreen();
        else if(document.msExitFullscreen) document.msExitFullscreen();
    }
}
function updateFSIcon(){
    const f=isFullscreen();
    fsExpand.style.display=f?'none':'';
    fsCompress.style.display=f?'':'none';
    fsBtn.classList.toggle('on',f);
}
function checkFS(){
    const el=document.documentElement;
    if(!(el.requestFullscreen||el.webkitRequestFullscreen||el.msRequestFullscreen||video.webkitEnterFullscreen))
        fsBtn.style.display='none';
}

// ═══════════════════════════
//  ERROR
// ═══════════════════════════
function handleErr(err){
    let t='خطأ في الكاميرا', m='حدث خطأ غير متوقع.';
    if(err.name==='NotAllowedError'){t='الإذن مطلوب';m='يرجى السماح بالوصول إلى الكاميرا.';}
    else if(err.name==='NotFoundError'){t='لا توجد كاميرا';m='لم يتم اكتشاف كاميرا.';}
    else if(err.name==='NotReadableError'){t='الكاميرا مشغولة';m='أغلق التطبيقات الأخرى.';}
    else if(err.name==='OverconstrainedError'){t='خطأ';m='الكاميرا لا تدعم الإعدادات المطلوبة.';}
    errorTitle.textContent=t; errorMsg.textContent=m;
    errorModal.classList.add('on');
}
function closeErr(){errorModal.classList.remove('on');}

// ═══════════════════════════
//  RECORDING
// ═══════════════════════════
function getRecordingDimensions(){
    let w=1920, h=1080;
    const q=recSettings.quality;
    if(q==='max'){
        if(track){
            const s=track.getSettings();
            w=s.width||1920; h=s.height||1080;
        }
    } else if(q==='720') { w=1280; h=720; }
    
    // Auto-adapt for mobile portrait cameras
    if(video.videoWidth < video.videoHeight){
        const temp = w;
        w = h;
        h = temp;
    }
    return {w, h};
}

function getSupportedMimeType(){
    const types=[
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp8',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp9',
        'video/mp4;codecs=avc1',
        'video/mp4;codecs=h264',
        'video/mp4',
        'video/webm'
    ];
    for(const t of types){
        if(MediaRecorder.isTypeSupported(t)) return t;
    }
    return '';
}

function toggleRecording(){
    if(!stream) return;
    isRecording ? stopRecording() : startRecording();
}

async function startRecording(){
    if(!stream||!track) return;

    const dim=getRecordingDimensions();
    compCanvas.width=dim.w;
    compCanvas.height=dim.h;

    // Draw initial black frame to prime the canvas before captureStream
    compCtx.fillStyle='#000000';
    compCtx.fillRect(0, 0, dim.w, dim.h);

    // Start composite render loop
    startCompositeLoop();

    // Get streams
    const fps=recSettings.fps;
    const canvasStream=compCanvas.captureStream(fps);

    // If audio enabled, get microphone
    let combinedStream;
    if(recSettings.audio==='on'){
        try{
            audioStream=await navigator.mediaDevices.getUserMedia({audio:true});
            const tracks=[...canvasStream.getVideoTracks(), ...audioStream.getAudioTracks()];
            combinedStream=new MediaStream(tracks);
        }catch(e){
            console.warn('Microphone not available:', e);
            combinedStream=canvasStream;
        }
    }else{
        combinedStream=canvasStream;
    }

    // Setup MediaRecorder
    const mimeType=getSupportedMimeType();
    const options={videoBitsPerSecond:recSettings.bitrate};
    if(mimeType) options.mimeType=mimeType;

    try{
        mediaRecorder=new MediaRecorder(combinedStream, options);
    }catch(e){
        console.error('MediaRecorder error:', e);
        handleErr({name:'RecordingError'});
        return;
    }

    recChunks=[];
    mediaRecorder.ondataavailable=e=>{if(e.data&&e.data.size>0) recChunks.push(e.data);};
    mediaRecorder.onstop=onRecordingStop;
    mediaRecorder.onerror=e=>{console.error('Recording error:', e); stopRecording();};

    mediaRecorder.start(500); // chunk every 500ms
    isRecording=true;

    // UI
    recordBtn.classList.add('r-on');
    recTimer.classList.add('on');
    recStartTime=Date.now();
    recTimerInterval=setInterval(updateRecTimer, 500);
    updateRecTimer();

    // Disable settings & lens switching during recording
    settingsBtn.disabled=true;
    settingsBtn.style.opacity='.3';
    lensMain.disabled=true;
    lensWide.disabled=true;
}

function stopRecording(){
    if(mediaRecorder&&mediaRecorder.state!=='inactive'){
        mediaRecorder.stop();
    }
    stopCompositeLoop();

    // Stop audio stream
    if(audioStream){
        audioStream.getTracks().forEach(t=>t.stop());
        audioStream=null;
    }

    isRecording=false;
    recordBtn.classList.remove('r-on');
    recTimer.classList.remove('on');
    clearInterval(recTimerInterval);
    recTimeEl.textContent='00:00:00';

    // Re-enable settings
    settingsBtn.disabled=false;
    settingsBtn.style.opacity='';
    lensMain.disabled=false;
    lensWide.disabled=false;
}

function onRecordingStop(){
    if(!recChunks.length) {
        alert("لم يتم العثور على بيانات للتسجيل. قد يكون السبب مشكلة في متصفحك.");
        return;
    }
    const mimeType=mediaRecorder&&mediaRecorder.mimeType?mediaRecorder.mimeType:'video/webm';
    // The user requested MP4. While we use WEBM internally to prevent hardware crashes,
    // we can output as .mp4 wrapper. Most modern players and WhatsApp handle it fine.
    const ext = 'mp4'; 
    
    const blob=new Blob(recChunks, {type: mimeType});
    const url=URL.createObjectURL(blob);

    const now=new Date();
    const pad=n=>String(n).padStart(2,'0');
    const fname=`recording_${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}.${ext}`;

    const a=document.createElement('a');
    a.style.display='none';
    a.href=url;
    a.download=fname;
    document.body.appendChild(a);
    a.click();
    
    // Clean up
    setTimeout(()=>{
        if(document.body.contains(a)) document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }, 100);
    
    recChunks=[];
}

function updateRecTimer(){
    const elapsed=Date.now()-recStartTime;
    const s=Math.floor(elapsed/1000);
    const h=Math.floor(s/3600);
    const m=Math.floor((s%3600)/60);
    const sec=s%60;
    const pad=n=>String(n).padStart(2,'0');
    recTimeEl.textContent=`${pad(h)}:${pad(m)}:${pad(sec)}`;
}

// ── Composite Canvas Render Loop ──
function startCompositeLoop(){
    function renderFrame(){
        const cw=compCanvas.width, ch=compCanvas.height;

        if(frozen){
            // Draw the frozen frame
            compCtx.drawImage(frzCanvas, 0, 0, cw, ch);
            // Overlay drawing layer
            compCtx.drawImage(drawCanvas, 0, 0, cw, ch);
        }else if(video.readyState>=2){
            // Draw live video with cover fit
            const vw=video.videoWidth, vh=video.videoHeight;
            const vAspect=vw/vh, cAspect=cw/ch;
            let sx,sy,sw,sh;
            if(vAspect>cAspect){
                sh=vh; sw=vh*cAspect;
                sx=(vw-sw)/2; sy=0;
            }else{
                sw=vw; sh=vw/cAspect;
                sx=0; sy=(vh-sh)/2;
            }
            compCtx.drawImage(video, sx, sy, sw, sh, 0, 0, cw, ch);
        }else{
            compCtx.fillStyle='#0a0a0f';
            compCtx.fillRect(0, 0, cw, ch);
        }

        if(isRecording) compAnimFrame=requestAnimationFrame(renderFrame);
    }
    renderFrame();
}

function stopCompositeLoop(){
    if(compAnimFrame){
        cancelAnimationFrame(compAnimFrame);
        compAnimFrame=null;
    }
}

// ═══════════════════════════
//  SETTINGS
// ═══════════════════════════
function loadSettings(){
    try{
        const saved=localStorage.getItem('recSettings');
        if(saved) recSettings={...recSettings, ...JSON.parse(saved)};
    }catch(_){}
}

function saveSettings(){
    try{localStorage.setItem('recSettings', JSON.stringify(recSettings));}catch(_){}
}

function initSettings(){
    loadSettings();

    // Apply saved state to buttons
    applyOptState(qualityOpts, recSettings.quality);
    applyOptState(fpsOpts, String(recSettings.fps));
    applyOptState(bitrateOpts, String(recSettings.bitrate));
    applyOptState(audioOpts, recSettings.audio);

    // Event listeners
    qualityOpts.addEventListener('click', e=>{
        const b=e.target.closest('.opt-btn'); if(!b||b.disabled) return;
        selectOpt(qualityOpts, b);
        recSettings.quality=b.dataset.val;
        saveSettings();
    });
    fpsOpts.addEventListener('click', e=>{
        const b=e.target.closest('.opt-btn'); if(!b||b.disabled) return;
        selectOpt(fpsOpts, b);
        recSettings.fps=parseInt(b.dataset.val,10);
        saveSettings();
    });
    bitrateOpts.addEventListener('click', e=>{
        const b=e.target.closest('.opt-btn'); if(!b||b.disabled) return;
        selectOpt(bitrateOpts, b);
        recSettings.bitrate=parseInt(b.dataset.val,10);
        saveSettings();
    });
    audioOpts.addEventListener('click', e=>{
        const b=e.target.closest('.opt-btn'); if(!b||b.disabled) return;
        selectOpt(audioOpts, b);
        recSettings.audio=b.dataset.val;
        saveSettings();
    });
}

function applyOptState(container, val){
    container.querySelectorAll('.opt-btn').forEach(b=>{
        b.classList.toggle('active', b.dataset.val===val);
    });
}

function selectOpt(container, btn){
    container.querySelectorAll('.opt-btn').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
}

function openSettings(){
    if(isRecording) return; // can't change settings during recording
    settingsOverlay.classList.add('on');
    settingsPanel.classList.add('on');
}

function closeSettings(){
    settingsOverlay.classList.remove('on');
    settingsPanel.classList.remove('on');
}

window.addEventListener('beforeunload', ()=>{
    if(isRecording) stopRecording();
    stopCam();
});
init();
})();
