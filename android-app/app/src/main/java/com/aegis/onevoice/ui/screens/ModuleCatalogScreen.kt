package com.aegis.onevoice.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aegis.onevoice.core.model.AegisModule
import com.aegis.onevoice.ui.components.AegisCard
import com.aegis.onevoice.ui.theme.AegisColors

@Composable
fun ModuleCatalogScreen(
    onOpenModule: (AegisModule) -> Unit,
) {
    val categories = listOf("All", "Regulations", "Documents", "Workflows", "Risk")
    var selectedCategory by remember { mutableStateOf("All") }
    var search by remember { mutableStateOf("") }

    val filtered = remember(selectedCategory, search) {
        AegisModule.entries.filter { mod ->
            val catOk = selectedCategory == "All" || mod.category == selectedCategory
            val q = search.trim().lowercase()
            val qOk = q.isEmpty() || mod.displayName.lowercase().contains(q) ||
                mod.subtitle.lowercase().contains(q) || mod.description.lowercase().contains(q)
            catOk && qOk
        }
    }

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val columns = when {
            maxWidth >= 840.dp -> 4
            maxWidth >= 600.dp -> 3
            else -> 2
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("All 12 AEGIS Modules", style = MaterialTheme.typography.headlineMedium)

            OutlinedTextField(
                value = search,
                onValueChange = { search = it },
                leadingIcon = { Icon(Icons.Default.Search, null) },
                placeholder = { Text("Search modules...") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(14.dp),
            )

            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(categories) { cat ->
                    FilterChip(
                        selected = selectedCategory == cat,
                        onClick = { selectedCategory = cat },
                        label = { Text(cat, fontSize = 12.sp) },
                    )
                }
            }

            LazyVerticalGrid(
                columns = GridCells.Fixed(columns),
                contentPadding = PaddingValues(bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                items(filtered) { module ->
                    val accent = Color(module.accentHex)
                    AegisCard(
                        borderColor = accent.copy(alpha = 0.45f),
                        onClick = { onOpenModule(module) },
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(10.dp)
                                    .clip(RoundedCornerShape(3.dp))
                                    .background(accent)
                            )
                            Text(
                                text = module.number,
                                fontSize = 11.sp,
                                fontFamily = FontFamily.Monospace,
                                color = AegisColors.TextMuted,
                            )
                        }
                        Spacer(Modifier.height(10.dp))
                        Text(
                            text = module.displayName,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                            color = AegisColors.TextPrimary,
                        )
                        Text(
                            text = module.subtitle,
                            fontSize = 11.sp,
                            color = accent,
                        )
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = module.description,
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 3,
                        )
                    }
                }
            }
        }
    }
}
