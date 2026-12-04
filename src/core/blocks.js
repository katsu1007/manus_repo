/* Conservative 2D DXF block INSERT expander. It never guesses non-circular geometry. */
const EPS = 1e-10;
const IDENTITY = { a:1, b:0, c:0, d:1, e:0, f:0 };

function multiply(p, q) {
  return {
    a:p.a*q.a+p.c*q.b, b:p.b*q.a+p.d*q.b,
    c:p.a*q.c+p.c*q.d, d:p.b*q.c+p.d*q.d,
    e:p.a*q.e+p.c*q.f+p.e, f:p.b*q.e+p.d*q.f+p.f
  };
}
function apply(m, p) { return p ? { ...p, x:m.a*p.x+m.c*p.y+m.e, y:m.b*p.x+m.d*p.y+m.f } : p; }
function normalizedName(name) { return String(name ?? '').toUpperCase(); }
function rawNumber(entity, code, fallback=0) {
  const pair=entity.raw?.find(p=>p.code===code);
  if(!pair) return fallback;
  const n=Number(pair.value); return Number.isFinite(n)?n:fallback;
}
function insertionMatrix(insert, blockBase, columnSpacing=0, rowSpacing=0) {
  const p=insert.insert;
  if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)) return null;
  const scale=insert.scale??{x:1,y:1,z:1};
  const sx=scale.x??1, sy=scale.y??1;
  const theta=(insert.rotation??0)*Math.PI/180, cos=Math.cos(theta), sin=Math.sin(theta);
  const a=cos*sx, b=sin*sx, c=-sin*sy, d=cos*sy;
  const bx=blockBase?.x??0, by=blockBase?.y??0;
  const e=p.x+a*columnSpacing+c*rowSpacing-a*bx-c*by;
  const f=p.y+b*columnSpacing+d*rowSpacing-b*bx-d*by;
  return {a,b,c,d,e,f};
}
function conformalScale(m) {
  const ux=Math.hypot(m.a,m.b), uy=Math.hypot(m.c,m.d), dot=m.a*m.c+m.b*m.d;
  const scale=Math.max(ux,uy,1);
  return Math.abs(ux-uy)<=1e-9*scale && Math.abs(dot)<=1e-9*scale*scale ? (ux+uy)/2 : null;
}
function arcSweepDeg(start,end) {
  let d=(end-start)%360;
  if(d<=0) d+=360;
  return d;
}
// dxf-core deliberately retains DIMENSION coordinates in raw. Decode a narrow,
// unambiguous XY linear/aligned contract here without modifying that source data.
// Graphic dimension blocks are NOT flattened into LINE/POINT fixture/wall inputs.
function transformDimension(entity,m,scale,determinant,blocks,xyPath,report) {
  const fail=(code,message)=>{ report(code,`${message} Source DIMENSION is retained; no transformed annotation was emitted.`); return null; };
  if(!Array.isArray(entity.raw))
    return fail('DIMENSION_GEOMETRY_INVALID','DIMENSION raw fields are malformed.');
  const fields=new Map();
  for(const p of entity.raw) {
    if(!p||!Number.isInteger(p.code)||typeof p.value!=='string') return fail('DIMENSION_GEOMETRY_INVALID','DIMENSION raw fields are malformed.');
    if(!fields.has(p.code)) fields.set(p.code,[]);
    fields.get(p.code).push(p.value);
  }
  const number=(code,fallback=null)=>{
    const values=fields.get(code);
    if(!values) return fallback;
    if(values.length!==1||values[0].trim()==='') return NaN;
    return Number(values[0]);
  };
  const flags=number(70), type=Number.isSafeInteger(flags)&&flags>=0?flags&7:null;
  if(type!==0&&type!==1||flags>255||(flags&24)!==0||(flags&64)!==0)
    return fail('DIMENSION_TYPE_TRANSFORM_UNSUPPORTED','Only linear/aligned DIMENSION types and their known flags are supported.');
  if(!Object.values(m).every(Number.isFinite)||!Number.isFinite(determinant))
    return fail('DIMENSION_TRANSFORM_INVALID','DIMENSION transform is not finite and non-degenerate.');
  // Unlike the legacy circular-geometry tolerance, use the actual scale here:
  // a small INSERT must not conceal a material relative dimensional distortion.
  const ux=Math.hypot(m.a,m.b), uy=Math.hypot(m.c,m.d), actualScale=Math.max(ux,uy);
  const dot=m.a*m.c+m.b*m.d;
  if(scale===null||Math.abs(ux-uy)>1e-9*actualScale||Math.abs(dot)>1e-9*actualScale*actualScale)
    return fail('DIMENSION_NONUNIFORM_TRANSFORM_UNSUPPORTED','Non-uniform or sheared INSERT transforms do not preserve the supported dimension length/angle contract.');
  if(!Number.isFinite(scale)||scale<=0)
    return fail('DIMENSION_TRANSFORM_INVALID','DIMENSION transform is not finite and non-degenerate.');
  if(determinant<0) return fail('DIMENSION_REFLECTION_UNSUPPORTED','Reflected DIMENSION text/arrow orientation is not supported.');
  const normal=[number(210,0),number(220,0),number(230,1)];
  const extrusion=entity.extrusion??{x:0,y:0,z:1};
  if(!normal.every(Number.isFinite)||![extrusion.x,extrusion.y,extrusion.z].every(Number.isFinite))
    return fail('DIMENSION_GEOMETRY_INVALID','DIMENSION extrusion is invalid or ambiguous.');
  if(Math.abs(normal[0])>EPS||Math.abs(normal[1])>EPS||Math.abs(normal[2]-1)>EPS
      ||Math.abs(extrusion.x)>EPS||Math.abs(extrusion.y)>EPS||Math.abs(extrusion.z-1)>EPS)
    return fail('DIMENSION_EXTRUSION_UNSUPPORTED','DIMENSION OCS-to-WCS conversion for non-default extrusion is not supported.');
  if(!xyPath) return fail('DIMENSION_NON_XY_TRANSFORM_UNSUPPORTED','An ancestor INSERT or block base is outside the supported XY plane.');
  const oblique=number(52,0), horizontal=number(51,0);
  if(![oblique,horizontal].every(Number.isFinite)) return fail('DIMENSION_GEOMETRY_INVALID','DIMENSION oblique/horizontal direction is invalid or ambiguous.');
  if(Math.abs(oblique)>EPS) return fail('DIMENSION_OBLIQUE_TRANSFORM_UNSUPPORTED','Oblique extension-line DIMENSION geometry is not supported.');
  if(Math.abs(horizontal)>EPS) return fail('DIMENSION_HORIZONTAL_DIRECTION_UNSUPPORTED','Non-default DIMENSION UCS horizontal direction is not supported.');
  if([15,25,35,16,26,36].some(code=>fields.has(code)))
    return fail('DIMENSION_GEOMETRY_INVALID','Linear/aligned DIMENSION contains definition points for an unsupported subtype.');
  const points={};
  for(const code of [10,11,12,13,14]) {
    if(code===12&&![12,22,32].some(c=>fields.has(c))) continue;
    const x=number(code), y=number(code+10), z=number(code+20,0);
    if(![x,y,z].every(Number.isFinite)) return fail('DIMENSION_GEOMETRY_INVALID','DIMENSION definition points are missing, invalid, or ambiguous.');
    if(Math.abs(z)>EPS) return fail('DIMENSION_NON_XY_TRANSFORM_UNSUPPORTED','DIMENSION definition points have non-zero Z; silent XY projection is not supported.');
    points[code]=apply(m,{x,y,z});
    if(![points[code].x,points[code].y].every(Number.isFinite)) return fail('DIMENSION_TRANSFORM_INVALID','Transformed DIMENSION coordinates overflowed.');
  }
  const rotation=number(50,0), textRotation=number(53), measurement=number(42);
  if(!Number.isFinite(rotation)||(textRotation!==null&&!Number.isFinite(textRotation))
      ||(measurement!==null&&(!Number.isFinite(measurement)||measurement<0)))
    return fail('DIMENSION_GEOMETRY_INVALID','DIMENSION rotation or stored CAD measurement is invalid or ambiguous.');
  const angle=degrees=>{
    const r=degrees*Math.PI/180;
    const transformed=Math.atan2(m.b*Math.cos(r)+m.d*Math.sin(r),m.a*Math.cos(r)+m.c*Math.sin(r))*180/Math.PI;
    return (transformed%360+360)%360;
  };
  const alignedAngle=Math.atan2(points[14].y-points[13].y,points[14].x-points[13].x)*180/Math.PI;
  const alignedLength=Math.hypot(points[14].x-points[13].x,points[14].y-points[13].y);
  if(type===1&&(!Number.isFinite(alignedLength)||alignedLength<=EPS))
    return fail('DIMENSION_GEOMETRY_INVALID','Aligned DIMENSION has degenerate extension definition points.');
  const rotationDeg=type===0?angle(rotation):(alignedAngle%360+360)%360;
  const textRotationDeg=textRotation===null?null:angle(textRotation);
  if(!Number.isFinite(rotationDeg)||(textRotationDeg!==null&&!Number.isFinite(textRotationDeg)))
    return fail('DIMENSION_TRANSFORM_INVALID','Transformed DIMENSION angle overflowed.');
  const measurementCad=measurement===null?null:measurement*scale;
  if(measurementCad!==null&&!Number.isFinite(measurementCad)) return fail('DIMENSION_TRANSFORM_INVALID','Transformed DIMENSION CAD measurement overflowed.');
  const names=fields.get(2), blockName=names?.length===1?names[0]:null;
  if(names&&(names.length!==1||!blockName?.trim())) return fail('DIMENSION_GEOMETRY_INVALID','DIMENSION graphic block reference is ambiguous or empty.');
  const graphicBlock=blocks.get(normalizedName(blockName));
  if(!graphicBlock) report('DIMENSION_GRAPHIC_BLOCK_NOT_FOUND','DIMENSION definition points were transformed as annotation metadata, but no graphic dimension block was found; rendering is not complete.');
  return {
    annotationOnly:true, coordinateSpace:'modelspace_xy_block_transformed',
    sourceCoordinateSpace:'block_definition_xy', dimensionTypeCode:type,
    definitionPoints:points, rotationDeg,
    rotationBasis:type===0?'group_50_or_default':'aligned_definition_points',
    textRotationDeg,
    measurementCad, measurementBasis:'stored_group_42_scaled_not_physical',
    graphicBlockName:blockName, graphicBlockAvailable:!!graphicBlock,
    graphicBlockExpanded:false
  };
}
function transformEntity(entity,m,blockPath,insertHandlePath,arrayPath,layerOverride,diagnostics,blocks,xyPath) {
  const scale=conformalScale(m), determinant=m.a*m.d-m.b*m.c;
  const out={...entity,blockPath:blockPath.map(p=>p.name),insertHandlePath:[...insertHandlePath],insertArrayPath:arrayPath.map(p=>({...p})),layer:entity.layer==='0'?(layerOverride??'0'):entity.layer};
  const mapDirAngle=angle=>{
    const r=angle*Math.PI/180, x=Math.cos(r), y=Math.sin(r);
    return Math.atan2(m.b*x+m.d*y,m.a*x+m.c*y);
  };
  if(entity.type==='LINE') { out.start=apply(m,entity.start); out.end=apply(m,entity.end); }
  else if(entity.type==='LWPOLYLINE') {
    const hasBulge=(entity.points??[]).some(p=>Math.abs(p.bulge??0)>EPS);
    if(hasBulge&&scale===null) {
      diagnostics.push({code:'NON_CIRCULAR_TRANSFORM_UNSUPPORTED',handle:entity.handle??null,blockPath:blockPath.map(p=>p.name),entityType:entity.type,message:'Bulged polyline becomes elliptical under this affine transform; entity was skipped.'});
      return null;
    }
    out.points=(entity.points??[]).map(p=>({...p,...apply(m,p),bulge:(p.bulge??0)*(determinant<0?-1:1)}));
  }
  else if(entity.type==='ARC') {
    if(scale===null) {
      diagnostics.push({code:'NON_CIRCULAR_TRANSFORM_UNSUPPORTED',handle:entity.handle??null,blockPath:blockPath.map(p=>p.name),entityType:entity.type,message:'Circular arc becomes elliptical under this affine transform; entity was skipped.'});
      return null;
    }
    out.center=apply(m,entity.center);
    out.radius=entity.radius*scale;
    const oldStart=entity.startAngle, sweep=arcSweepDeg(entity.startAngle,entity.endAngle)*Math.sign(determinant||1);
    out.transformedStartAngleRad=mapDirAngle(oldStart);
    out.transformedSweepRad=sweep*Math.PI/180;
  }
  else if(entity.type==='CIRCLE') {
    if(scale===null) {
      diagnostics.push({code:'NON_CIRCULAR_TRANSFORM_UNSUPPORTED',handle:entity.handle??null,blockPath:blockPath.map(p=>p.name),entityType:entity.type,message:'Circle becomes an ellipse under this affine transform; entity was skipped.'});
      return null;
    }
    out.center=apply(m,entity.center); out.radius=entity.radius*scale;
  }
  else if(entity.type==='ELLIPSE') {
    if(scale===null) {
      diagnostics.push({code:'NON_CIRCULAR_TRANSFORM_UNSUPPORTED',handle:entity.handle??null,blockPath:blockPath.map(p=>p.name),entityType:entity.type,message:'Ellipse is not preserved under this affine transform; entity was skipped.'});
      return null;
    }
    if(!entity.center||!entity.majorAxis||![entity.center.x,entity.center.y,entity.majorAxis.x,entity.majorAxis.y].every(Number.isFinite)) {
      diagnostics.push({code:'ELLIPSE_GEOMETRY_INVALID',handle:entity.handle??null,blockPath:blockPath.map(p=>p.name),entityType:entity.type,message:'Ellipse center or major axis is invalid; entity was skipped.'});
      return null;
    }
    out.center=apply(m,entity.center);
    out.majorAxis={...entity.majorAxis,x:m.a*entity.majorAxis.x+m.c*entity.majorAxis.y,y:m.b*entity.majorAxis.x+m.d*entity.majorAxis.y};
    const extrusion=entity.extrusion??{x:0,y:0,z:1};
    out.extrusion={...extrusion,z:(extrusion.z??1)*Math.sign(determinant||1)};
  }
  else if(entity.type==='POINT') out.point=apply(m,entity.point);
  else if(entity.type==='TEXT'||entity.type==='MTEXT') {
    out.insert=apply(m,entity.insert); out.align=apply(m,entity.align);
    if(Number.isFinite(entity.rotation)) out.rotation=mapDirAngle(entity.rotation)*180/Math.PI;
    if(Number.isFinite(entity.height)&&scale!==null) out.height=entity.height*scale;
  }
  else if(entity.type==='DIMENSION') {
    out.dimensionGeometry=transformDimension(entity,m,scale,determinant,blocks,xyPath,(code,message)=>{
      diagnostics.push({code,handle:entity.handle??null,blockPath:blockPath.map(p=>p.name),entityType:entity.type,message});
    });
    if(!out.dimensionGeometry) return null;
    // raw and dimensionValue remain canonical SOURCE metadata (including unit
    // literals). Only dimensionGeometry carries transformed CAD coordinates.
  }
  else {
    diagnostics.push({code:'BLOCK_ENTITY_NOT_TRANSFORMED',handle:entity.handle??null,blockPath:blockPath.map(p=>p.name),entityType:entity.type,message:'Entity is retained as source metadata but not emitted as transformed geometry.'});
    return null;
  }
  out.transformConformalScale=scale;
  return out;
}

/** Flatten model-space block inserts into transformed child entities, preserving source handles and block paths. */
export function expandDxfInserts(document,options={}) {
  const maxDepth=options.maxDepth??16, maxEntities=options.maxEntities??250_000;
  if(!Number.isInteger(maxDepth)||maxDepth<0) throw new RangeError('maxDepth must be a non-negative integer');
  if(!Number.isInteger(maxEntities)||maxEntities<1) throw new RangeError('maxEntities must be a positive integer');
  const blocks=new Map();
  for(const block of document.blocks??[]) if(block.name) blocks.set(normalizedName(block.name),block);
  const entities=[], diagnostics=[];
  let expandedInserts=0, limitReached=false;
  const emit=(entity)=>{
    if(entities.length>=maxEntities){
      if(!limitReached) diagnostics.push({code:'BLOCK_EXPANSION_LIMIT',message:`Expanded entity count reached maxEntities=${maxEntities}.`});
      limitReached=true; return false;
    }
    entities.push(entity); return true;
  };
  function visitInsert(insert,parentMatrix,parentPath,parentHandlePath,parentArrayPath,inheritedLayer,active,depth,parentXY=true) {
    if(limitReached)return;
    const extrusion=insert.extrusion??{x:0,y:0,z:1};
    if(Math.abs(extrusion.x??0)>EPS||Math.abs(extrusion.y??0)>EPS||Math.abs((extrusion.z??1)-1)>EPS) {
      diagnostics.push({code:'INSERT_EXTRUSION_UNSUPPORTED',handle:insert.handle??null,blockName:insert.blockName??null,message:'INSERT has a non-default extrusion; its OCS-to-WCS transform is not applied.'});
      return;
    }
    const name=insert.blockName;
    const block=blocks.get(normalizedName(name));
    if(!block){diagnostics.push({code:'INSERT_BLOCK_NOT_FOUND',handle:insert.handle??null,blockName:name??null,message:'INSERT references a block definition that was not found.'});return;}
    const key=normalizedName(block.name);
    if(active.has(key)){diagnostics.push({code:'CYCLIC_BLOCK_REFERENCE',handle:insert.handle??null,blockName:block.name,message:'Recursive block reference detected; branch skipped.'});return;}
    if(depth>=maxDepth){diagnostics.push({code:'BLOCK_DEPTH_LIMIT',handle:insert.handle??null,blockName:block.name,message:`Nested block depth reached maxDepth=${maxDepth}.`});return;}
    const rows=Math.max(1,Math.trunc(insert.rows??1)), columns=Math.max(1,Math.trunc(insert.columns??1));
    const rowSpacing=insert.rowSpacing??rawNumber(insert,45,0), columnSpacing=insert.columnSpacing??rawNumber(insert,44,0);
    const path=[...parentPath,{name:block.name,handle:insert.handle??null}];
    const handlePath=[...parentHandlePath,insert.handle??null];
    const childActive=new Set(active); childActive.add(key);
    const arrayCount=rows*columns;
    if(!Number.isSafeInteger(arrayCount)||arrayCount>maxEntities){diagnostics.push({code:'INSERT_ARRAY_LIMIT',handle:insert.handle??null,blockName:block.name,message:'Insert array dimensions exceed the configured expansion budget.'});return;}
    for(let row=0;row<rows&&!limitReached;row++) for(let col=0;col<columns&&!limitReached;col++) {
      const local=insertionMatrix(insert,block.base,col*columnSpacing,row*rowSpacing);
      if(!local){diagnostics.push({code:'INSERT_MISSING_POSITION',handle:insert.handle??null,blockName:block.name,message:'INSERT has no finite insertion point.'});return;}
      const matrix=multiply(parentMatrix,local);
      if(Math.abs(matrix.a*matrix.d-matrix.b*matrix.c)<EPS) {
        diagnostics.push({code:'DEGENERATE_INSERT_TRANSFORM',handle:insert.handle??null,blockName:block.name,message:'Zero-area INSERT transform skipped.'});continue;
      }
      expandedInserts++;
      const effectiveLayer=insert.layer==='0'?(inheritedLayer??'0'):insert.layer;
      const insertZ=insert.insert?.z??0, baseZ=block.base?.z??0;
      const xyPath=parentXY&&Number.isFinite(insertZ)&&Number.isFinite(baseZ)&&Math.abs(insertZ)<=EPS&&Math.abs(baseZ)<=EPS;
      const arrayPath=[...parentArrayPath,{row,column:col}];
      for(const child of block.entities??[]) {
        if(child.type==='INSERT') visitInsert(child,matrix,path,handlePath,arrayPath,effectiveLayer,childActive,depth+1,xyPath);
        else {
          const transformed=transformEntity(child,matrix,path,handlePath,arrayPath,effectiveLayer,diagnostics,blocks,xyPath);
          if(transformed&&!emit(transformed)) break;
        }
        if(limitReached)break;
      }
    }
  }

  for(const entity of document.entities??[]) {
    const isPaperSpace=entity.raw?.some(p=>p.code===67&&p.value==='1');
    if(isPaperSpace) emit(entity);
    else if(entity.type==='INSERT') visitInsert(entity,IDENTITY,[],[],[],entity.layer,new Set(),0);
    else emit(entity);
    if(limitReached)break;
  }
  return {entities,diagnostics,expandedInserts,expandedEntityCount:entities.length};
}
