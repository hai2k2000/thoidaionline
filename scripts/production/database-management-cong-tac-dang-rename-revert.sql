begin;

-- Hoàn tác 20261221100000_database_management_v1_cong_tac_dang_rename: trả tên và thứ tự cũ,
-- mở lại 2 loại đã bỏ, ngừng 5 loại mới (không xóa hồ sơ, form chỉ chuyển retired).
update public.db_record_types t
set name = x.name, sort_order = x.sort_order, active = true, updated_at = now()
from (
  values
    ('dang_ho_so_dang_vien', 'Hồ sơ đảng viên', 10),
    ('dang_bien_ban_sinh_hoat', 'Sinh hoạt chi bộ, nghị quyết và kết luận', 20),
    ('dang_phat_trien_ket_nap', 'Phát triển Đảng, kết nạp và chuyển sinh hoạt', 30),
    ('dang_kiem_tra_giam_sat', 'Kiểm tra, giám sát và đánh giá đảng viên', 40),
    ('dang_bao_cao_cong_van', 'Văn bản chỉ đạo, hướng dẫn và triển khai', 50),
    ('dang_dai_hoi', 'Hồ sơ đại hội chi bộ các nhiệm kỳ', 60),
    ('dang_van_ban_dinh_ky', 'Kế hoạch, chương trình công tác Đảng định kỳ hằng năm', 70),
    ('dang_tong_ket_nam', 'Báo cáo định kỳ, sơ kết và tổng kết', 80),
    ('dang_danh_gia_xep_loai', 'Đánh giá, xếp loại tổ chức đảng và đảng viên hằng năm', 90),
    ('dang_khen_thuong_ky_luat', 'Thi đua, khen thưởng và kỷ luật', 100)
) as x(code, name, sort_order)
where t.code = x.code;

update public.db_form_definitions
set status = 'retired'
where status = 'published'
  and record_type_id in (
    select id from public.db_record_types
    where code in (
      'dang_kiem_tra_giam_sat_chi_bo', 'dang_ke_hoach_hoc_tap_hcm', 'dang_bao_cao_phat_sinh',
      'dang_chuong_trinh_hanh_dong', 'dang_ho_so_cuoc_thi'
    )
  );

update public.db_record_types
set active = false, updated_at = now()
where code in (
  'dang_kiem_tra_giam_sat_chi_bo', 'dang_ke_hoach_hoc_tap_hcm', 'dang_bao_cao_phat_sinh',
  'dang_chuong_trinh_hanh_dong', 'dang_ho_so_cuoc_thi'
);

notify pgrst, 'reload schema';

commit;
