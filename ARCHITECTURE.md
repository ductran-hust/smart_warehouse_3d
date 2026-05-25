# Kiến Trúc Hệ Thống (Architecture) - Smart Warehouse 3D

Tài liệu này mô tả kiến trúc kỹ thuật của hệ thống mô phỏng và quản lý kho hàng 3D tĩnh (Server-less). 

## 1. Tổng Quan Kiến Trúc (Architecture Overview)
Dự án được thiết kế theo mô hình **Client-side Monolith** (chạy hoàn toàn trên trình duyệt) để giảm độ trễ khi nội suy biểu đồ 3D và thuật toán. Toàn bộ tính toán về thuật toán tối ưu TSP (Traveling Salesperson Problem), A* Pathfinding và Render Loop được thực hiện bằng Vanilla JavaScript và chạy trực tiếp trên luồng Client.

## 2. Stack Công Nghệ (Technology Stack)
- **Engine Đồ Họa:** `Three.js` (Core Rendering, Lighting, InstancedMesh).
- **Core Logic:** Vanilla JavaScript (ES Module, phân chia qua Import/Export).
- **Giao Diện UI:** HTML5 + Vanilla CSS (Glassmorphism layout, tương tác DOM trực tiếp).
- **Lưu trữ dữ liệu:** Local JSON (`data/database.json`, `data/mapData.json`). (Chế độ Edit xuất bản trực tiếp thành file JSON).

## 3. Thiết Kế Hệ Thống Cốt Lõi (Core Systems)

### 3.1. Data Layer & State Management (Quản lý trạng thái)
Tất cả các State toàn cục đều được lưu trữ trực tiếp trong bộ nhớ (In-memory references) của `main.js`:
- `db`: Trạng thái hạt nhân, bao gồm danh sách Racks (kệ), Rack Types (loại kệ) và Inventory (Hàng hóa/Pallet).
- `mapData`: Metadata quy định chiều dài, rộng của kho và vị trí giới hạn.
- Khớp nối State-UI: UI elements được update trực tiếp qua các hàm như `syncEditorStats()`, `updateSimHUD()` ngay trong event listener để phản ứng nhanh nhất với thay đổi trên màn hình 3D.

### 3.2. Rendering System & Performance Optimization (Tối ưu hóa hiển thị)
Bí quyết để render mượt mà hàng ngàn kệ và chục ngàn sản phẩm ở 60 FPS nằm ở kĩ thuật Batching.
- **`THREE.InstancedMesh`:** Cấu trúc hạt nhân. Thay vì add 10,000 cái hộp (Pallet/Cột) vào Scene và khiến DrawCalls tăng vọt, hệ thống dùng 1 InstancedMesh duy nhất cho mỗi "loại" hình học và di chuyển toạ độ hàng ngàn phần tử thông qua `instanceMatrix`.
- **Phantom/Proxy Intersections (Thiết kế Collision Proxy):** Để tiết kiệm cho quá trình Raycaster (Lấy toạ độ chuột người dùng để select kệ), Engine không track trên các chi tiết sắt thép phức tạp của InstancedMesh mà tạo ra các block hộp chữ nhật vô hình (`proxies`) bao ngoài để gánh chịu phép tính toán Raycast.
- **Throttled Mini-map 2D:** Việc vẽ lên Sơ đồ 2D (canvas layout) trên góc màn hình không bị trói buộc với vòng lặp 60 FPS. Nó bị giới hạn chỉ render sau mỗi 6 frame (`frameCount % 6 === 0`) nhằm dư giả tài nguyên cho scene xử lý Raycast và Pathfinding.

### 3.3. Thuật toán điều hướng đường dẫn (Navigation & Routing Engine)
Được cô lập hoàn toàn ở `pathfinding.js` nhằm chia tách trách nhiệm:
1. **Quét màng 2D Spatial Occupancy**:
   Hệ thống khởi tạo bộ nhớ phẳng kích thước nhỏ (ví dụ 100x120 pixels/blocks) được scale down từ tọa độ Warehouse 3D. Mọi kệ hàng sinh ra sẽ quét một ranh giới hình chữ nhật (Bounding Box) đánh index số `1` (blocked). Còn lại số `0` (lối đi).
2. **Tìm đường A* (A-Star Heuristic)**: Sử dụng lưới Occupancy, thuật toán tìm lối đi qua những ô mang index `0`.
3. **RDP Path Smoothing**: Kết quả từ đường dạo qua Cell Grid luôn bị khúc khuỷu, nên thuật toán Ramer-Douglas-Peucker (RDP) nội suy bẻ cong và bỏ bớt các mốc nối không cần thiết để đường đi của công nhân/robot trông mềm mại hơn.
4. **Lộ trình TSP (Nearest Neighbour + 2-Opt)**: Để lấy được 10 kiện hàng với quãng đường tối ưu nhất, thuật toán sẽ sắp chèn Greedy Search sau đó dập 2-Opt nhằm cắt bỏ các đoạn lộ trình bị chéo nhau trên map.

### 3.4. Module Trình Chỉnh Sửa Đặc Biệt (Map Editor Tool)
- Chạy chung Runtime với Simulation Mode, quản trị Event Listener phân tách thông qua State `editMode === true`.
- Khi edit mode mở, mọi click vào floor không trigger logic tooltip/info mà trực tiếp thay đổi Data Layer (`db.racks`), đồng thời triệu hồi `buildRacksAndPallets()` để tái khởi động lại Occupancy Grid, InstancedMesh và Proxies ở trạng thái mới một cách Real-time.

## 4. Tóm lược File Logic (File Roles Breakdown)
| File | Nhiệm vụ (Role) | Chú thích |
|---|---|---|
| `main.js` | App Controller | Chứa vòng lặp Loop, Three.js Setup, Event Listeners, State Manager |
| `pathfinding.js` | Logic Utilities | Pure Functions. Nhận array Array Data -> Trả về Array Đường |
| `utils.js` | Helper Modules | Func vẽ sprites, tính khoảng cách học logic đơn lẻ. |
| `database.json`| Persistence | Mockup Database cho Layout, có khả năng Import / Export File System ảo. |
| `style.css` | UI/UX Core | Phân luồng component, Z-index và Animation tĩnh |
