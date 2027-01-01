import java.nio.file.Files;
import java.nio.file.Path;
import net.minecraft.core.registries.BuiltInRegistries;

// Maintainer utility. Run on a vanilla, Mojang-named 1.21.4 classpath.
// The only argument is the output path for vanilla-items-1.21.4.json.
class VanillaItemIds {
    public static void main(String[] args) throws Exception {
        net.minecraft.SharedConstants.tryDetectVersion();
        net.minecraft.server.Bootstrap.bootStrap();
        var items = BuiltInRegistries.ITEM.keySet().stream()
            .filter(id -> id.getNamespace().equals("minecraft"))
            .map(id -> id.getPath()).filter(id -> !id.equals("air"))
            .sorted().toList();
        var json = new StringBuilder("[");
        for (int i = 0; i < items.size(); i++) {
            if (i > 0) json.append(',');
            json.append(i % 6 == 0 ? "\n  " : " ").append('"').append(items.get(i)).append('"');
        }
        Files.writeString(Path.of(args[0]), json.append("\n]\n"));
    }
}
