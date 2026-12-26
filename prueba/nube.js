/* Reservas en línea: publica precios y horas ocupadas, y recibe solicitudes.
   Las citas y clientas siguen guardadas en este teléfono; a la nube solo suben horas ocupadas, sin nombres. */
const Nube = (() => {
  const demo = !!window.AE_DEMO, cfg = window.AE_CONFIG;
  const N = {modo: demo?'demo':cfg?'real':'apagada', usuario:null, solicitudes:[], error:'', otroTelefono:false, listo:false};
  let F, db, auth, dejar, reloj, ultimo='';
  const cambio = () => { if(typeof alCambiarNube==='function') alCambiarNube(); };
  const lee = (k,d) => { try{ return JSON.parse(localStorage.getItem(k)) ?? d; }catch(e){ return d; } };
  const pon = (k,v) => { try{ localStorage.setItem(k,JSON.stringify(v)); }catch(e){} };

  function cerrados(hoy){ // días sueltos y vacaciones, solo hasta donde las clientas pueden agendar
    const f=new Set((D.bloqueados||[]).filter(x=>x>=hoy)), d=deISO(hoy);
    for(let i=0;i<=(Number(D.reservas.maxDias)||30)+31;i++){ const x=fISO(d); if(vacDe(x)) f.add(x); d.setDate(d.getDate()+1); }
    return [...f].sort(); }
  function serviciosPub(){ const L=D.servicios.filter(enLinea), hay=L.some(conRetoque), p=v=>Number(v)>0?dinero(v):'Según el diseño';
    return L.filter(s=>!(hay&&suelto(s))).map(s=>({id:s.id, nombre:s.nombre, sec:s.seccion||'Otros', desc:s.desc||'', dur:Number(s.duracion), precio:precioTxt(s),
      rt:conRetoque(s)?{dur:Number(s.duracionR||s.duracion), p1:p(s.precioR1), p2:p(s.precioR2)}:null})); }
  // la página manda el retoque como "id|r|fecha de la última visita"
  const abrirSol = s => { let ultima=''; const servicios=(s.servicios||[]).map(x=>{ const [id,r,f]=String(x).split('|'); if(r==='r'&&/^\d{4}-\d\d-\d\d$/.test(f)) ultima=f; return id; }); return {...s, servicios, esRetoque:!!ultima, ultima}; };
  function info(){
    const hoy=fISO(new Date()), dias={};
    D.citas.forEach(c=>{ if(c.fecha<hoy||c.estado==='cancelada'||!c.duracion) return;
      const a=aMin(c.hora); (dias[c.fecha]=dias[c.fecha]||[]).push(`${a}-${a+Number(c.duracion)}`); });
    for(const k in dias) dias[k].sort();
    return {equipo:D.equipo, estudio:D.estudio||'AE Lashes', abierta:!!D.reservas.activa, whatsapp:telLimpio(D.reservas.whatsapp),
      nota:D.reservas.nota||'', minHoras:Number(D.reservas.minHoras), maxDias:Number(D.reservas.maxDias), margen:Number(D.margen)||0,
      horario:D.horario, bloqueados:cerrados(hoy), dias,
      ret:{...D.retoqueDias, nota:notaRet()}, servicios:serviciosPub()};
  }
  async function subir(forzar){
    if(N.modo==='apagada'||!N.usuario||N.otroTelefono||!N.listo) return;
    const i=info(), t=JSON.stringify(i); if(t===ultimo&&!forzar) return;
    try{
      if(demo) pon('ae-demo-agenda',i); else await F.setDoc(F.doc(db,'publico','agenda'),i);
      ultimo=t; if(N.error){ N.error=''; cambio(); }
    }catch(e){ N.error='No se pudo actualizar tu página de reservas. Revisa tu internet.'; cambio(); }
  }
  N.publicar = () => { clearTimeout(reloj); reloj=setTimeout(subir,600); };

  N.leerDemo = () => { N.solicitudes=lee('ae-demo-solicitudes',[]).map(abrirSol); };
  async function conectar(){ // al iniciar sesión
    const s=await F.getDoc(F.doc(db,'publico','agenda'));
    N.otroTelefono = s.exists() && s.data().equipo && s.data().equipo!==D.equipo; N.listo=true;
    dejar=F.onSnapshot(F.collection(db,'solicitudes'), r=>{ N.solicitudes=r.docs.map(d=>abrirSol({id:d.id,...d.data()})); N.error=''; cambio(); },
      e=>{ N.error=e.code==='permission-denied'?'Esta cuenta todavía no tiene permiso. Revisa el UID en las reglas de Firebase.':'Sin conexión con las reservas.'; cambio(); });
    await subir(true);
    if(!N.otroTelefono){ const v=await F.getDocs(F.query(F.collection(db,'apartados'),F.where('fecha','<',fISO(new Date())))); v.docs.forEach(d=>F.deleteDoc(d.ref).catch(()=>{})); }
  }
  N.usarEsteTelefono = async () => { N.otroTelefono=false; await subir(true); cambio(); };
  N.iniciar = async () => {
    if(demo){ N.usuario={email:'demo'}; N.listo=true; N.leerDemo(); await subir(true); cambio(); return; }
    if(!cfg) return;
    try{
      F=await import('./fb-admin.js'); const app=F.initializeApp(cfg); db=F.getFirestore(app); auth=F.getAuth(app);
      F.onAuthStateChanged(auth, u=>{ N.usuario=u; dejar&&dejar(); dejar=null; N.listo=false; N.solicitudes=[]; N.error='';
        if(u) conectar().catch(e=>{ N.error=e.code==='permission-denied'?'Esta cuenta todavía no tiene permiso. Revisa el UID en las reglas de Firebase.':'Sin conexión con las reservas.'; cambio(); }); cambio(); });
    }catch(e){ N.error='Sin conexión con las reservas.'; cambio(); }
  };
  N.entrar = (c,p) => F.signInWithEmailAndPassword(auth,c,p);
  N.salir = () => F.signOut(auth);
  N.recuperar = c => F.sendPasswordResetEmail(auth,c);
  // acepta o rechaza: borra nombre y teléfono de la nube y avisa el estado a la página de la clienta
  N.resolver = async (s,estado) => {
    if(demo){ pon('ae-demo-solicitudes',lee('ae-demo-solicitudes',[]).filter(x=>x.id!==s.id));
      pon('ae-demo-apartados',lee('ae-demo-apartados',[]).map(x=>x.id===s.id?{...x,estado}:x)); N.leerDemo(); await subir(true); cambio(); return; }
    const b=F.writeBatch(db); b.delete(F.doc(db,'solicitudes',s.id));
    b.set(F.doc(db,'apartados',s.id),{fecha:s.fecha,ini:s.ini,fin:s.fin,estado,creado:s.creado});
    if(!N.otroTelefono) b.set(F.doc(db,'publico','agenda'),info());
    await b.commit();
  };
  addEventListener('online',()=>subir(true));
  return N;
})();
