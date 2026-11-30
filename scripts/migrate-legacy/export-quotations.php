<?php
// Reads legacy quotations (no customer/company columns) and writes unserialized JSON.
$db = new mysqli('localhost', getenv('USER'), '', 'koteme_legacy', 0, '/tmp/mysql.sock');
$res = $db->query("SELECT id, user_id, created_on, quotation_set, quotation_group, main_quotation, inner1_quotation, inner2_quotation, main_estimation, inner1_estimation, inner2_estimation, main_estimation_price FROM quotation_details ORDER BY id");
$out = [];
while ($r = $res->fetch_assoc()) {
  foreach (['main_quotation','inner1_quotation','inner2_quotation','main_estimation','inner1_estimation','inner2_estimation'] as $f) {
    $r[$f] = ($r[$f] === null || $r[$f] === '') ? null : @unserialize($r[$f], ['allowed_classes' => false]);
  }
  $out[] = $r;
}
file_put_contents($argv[1], json_encode($out, JSON_PRETTY_PRINT | JSON_INVALID_UTF8_SUBSTITUTE));
echo count($out), " quotations\n";
