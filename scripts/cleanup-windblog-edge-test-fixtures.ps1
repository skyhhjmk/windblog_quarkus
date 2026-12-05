[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$DbContainer = "postgresdb",
    [string]$DbUser = "postgres",
    [string]$DbName = "postgres",
    [switch]$Apply
)

$ErrorActionPreference = "Stop"
# Fixtures left behind by suites that publish real rows into the configured
# database. Both families create a user and a published post per run and, until
# their own cleanup existed, nothing removed them:
#   edge-sync-user-%  / edge-post-%            (edge sync tests)
#   provenance-author-% / provenance-post-%    (PublicPreviewProvenanceTest)
# Keep these in step with the fixture prefixes used in src/test/java.
$fixtureUserLike = "'edge-sync-user-%','provenance-author-%'"
$fixturePostLike = "'edge-post-%','provenance-post-%'"

function Invoke-DatabaseSql {
    param([Parameter(Mandatory)][string]$Sql)

    $result = & docker exec $DbContainer psql -U $DbUser -d $DbName `
        -v ON_ERROR_STOP=1 -At -F "|" -c $Sql
    if ($LASTEXITCODE -ne 0) {
        throw "数据库查询失败，容器=$DbContainer，数据库=$DbName"
    }
    return $result
}

$previewSql = @"
select u.id, u.username, p.id, p.slug
from users u
left join posts p on p.user_id = u.id and p.slug like any(array[$fixturePostLike])
where u.username like any(array[$fixtureUserLike])
order by u.id, p.id;
"@

$preview = @(Invoke-DatabaseSql -Sql $previewSql)
if ($preview.Count -eq 0 -or ($preview.Count -eq 1 -and [string]::IsNullOrWhiteSpace($preview[0]))) {
    Write-Output "未找到测试夹具（边缘同步 / 公开预览溯源）。"
    exit 0
}

Write-Output "发现以下测试夹具（默认只读）："
$preview | ForEach-Object { Write-Output $_ }

if (-not $Apply) {
    Write-Output "如确认清理，请重新运行并显式添加 -Apply；当前未删除任何数据。"
    exit 0
}

if (-not $PSCmdlet.ShouldProcess(
        "$DbContainer/$DbName",
        "删除 edge-sync-user-* / provenance-author-* 用户及其配套测试文章")) {
    exit 0
}

$cleanupSql = @"
begin;
create temporary table test_fixture_users on commit drop as
select id
from users
where username like any(array[$fixtureUserLike]);

-- posts 删除会按外键级联删除 revisions、tags/media 关联和 comments。
delete from posts
where user_id in (select id from test_fixture_users)
  and slug like any(array[$fixturePostLike]);

-- 只删除已经没有文章/版本引用的测试用户，避免误伤其他关联数据。
delete from users u
where u.id in (select id from test_fixture_users)
  and not exists (select 1 from posts p where p.user_id = u.id)
  and not exists (select 1 from post_revisions r where r.created_by = u.id);

commit;
"@

Invoke-DatabaseSql -Sql $cleanupSql | ForEach-Object { Write-Output $_ }

$remainingSql = @"
select count(*)
from users
where username like any(array[$fixtureUserLike]);
"@
$remaining = (Invoke-DatabaseSql -Sql $remainingSql | Select-Object -Last 1).Trim()
if ($remaining -ne "0") {
    throw "清理后仍有 $remaining 个测试用户，脚本已停止，不再扩大删除范围。"
}

$remainingPostsSql = @"
select count(*)
from posts
where slug like any(array[$fixturePostLike]);
"@
$remainingPosts = (Invoke-DatabaseSql -Sql $remainingPostsSql | Select-Object -Last 1).Trim()
if ($remainingPosts -ne "0") {
    throw "清理后仍有 $remainingPosts 篇测试文章，脚本已停止。"
}

Write-Output "测试夹具清理完成（边缘同步 + 公开预览溯源）。"