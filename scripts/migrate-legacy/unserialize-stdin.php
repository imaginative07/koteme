<?php
// Reads a JSON array of PHP-serialized strings (or null) on stdin; writes a JSON array of the
// unserialized values on stdout. No classes are instantiated. Used by import-quotations.ts.
$in = json_decode(stream_get_contents(STDIN), true);
$out = [];
foreach ($in as $v) {
  $out[] = ($v === null || $v === '') ? null : @unserialize($v, ['allowed_classes' => false]);
}
echo json_encode($out, JSON_INVALID_UTF8_SUBSTITUTE | JSON_PRESERVE_ZERO_FRACTION);
