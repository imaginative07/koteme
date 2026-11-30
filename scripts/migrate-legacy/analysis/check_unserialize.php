<?php
$rows = json_decode(file_get_contents($argv[1]), true);
$ok=0;$bad=0;$fields=['main_quotation','inner1_quotation','inner2_quotation','main_estimation','inner1_estimation','inner2_estimation'];
$keys=[];$classes=0;
foreach($rows as $r){ foreach($fields as $f){ $v=$r[$f]; if($v===null||$v==='') continue;
  if(preg_match('/O:\d+:"/',$v)) $classes++;
  $u=@unserialize($v,['allowed_classes'=>false]);
  if($u===false && $v!=='b:0;'){ $bad++; } else { $ok++; if($f==='main_quotation' && is_array($u)) foreach(array_keys($u) as $k) $keys[is_int($k)?'(int)':$k]=1; } } }
echo "ok=$ok bad=$bad objects=$classes\n"; echo "top-level keys main_quotation: ".implode(', ',array_slice(array_keys($keys),0,40))."\n";
